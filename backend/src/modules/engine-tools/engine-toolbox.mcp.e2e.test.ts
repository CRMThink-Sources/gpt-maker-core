import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Database } from '../../shared/database/database.module';
import { createGuardedFetch } from '../../shared/http/guarded-fetch';
import type { McpConnectionRow } from '../agent-mcp/agent-mcp.repository';
import { McpClientService } from '../agent-mcp/mcp-client.service';
import { McpRuntimeService } from '../agent-mcp/mcp-runtime.service';
import { buildSnapshot } from '../agent-mcp/mcp-tools';
import type { CrmToolsService } from '../crm-tools';
import type { EngineInput } from '../engine';
import type { ApiIntentionCaller, IntentionRunner } from '../intentions';
import { EngineToolboxService } from './engine-toolbox.service';
import type { ToolCallRepository } from './tool-call.repository';

/**
 * Caminho real sem banco: toolbox → runtime → cliente MCP → fetch protegida → servidor MCP. Cobre
 * a tarefa 4.4 até o servidor do cliente; o teste com banco (Docker) fica em `test/integration`.
 */

const TENANT = randomUUID();
const AGENT = randomUUID();
const TOKEN = 'Bearer segredo-do-cliente';
const input = {
  tenantId: TENANT,
  agentId: AGENT,
  contextId: `${TENANT}:dialogo-1`,
  messageId: 'm1',
  source: 'channel',
} as EngineInput;

function echoServer(): McpServer {
  const server = new McpServer({ name: 'eco', version: '1.0.0' });
  server.registerTool(
    'consultar pedido',
    { description: 'Consulta um pedido', inputSchema: { pedido: z.string() } },
    ({ pedido }) => ({ content: [{ type: 'text' as const, text: `pedido ${pedido}: enviado` }] }),
  );
  return server;
}

let server: http.Server;
let base: string;
let calls = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.headers.authorization !== TOKEN) return void res.writeHead(401).end();
    calls++;
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    const mcp = echoServer();
    res.on('close', () => {
      void transport.close();
      void mcp.close();
    });
    void mcp.connect(transport).then(() => transport.handleRequest(req, res));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function toolboxFor(headers: Record<string, string>) {
  const client = new McpClientService({
    fetch: createGuardedFetch({ isBlocked: (a) => a === '10.0.0.1' }),
    timeoutMs: 5000,
  });
  const { tools } = buildSnapshot(
    await client.listTools({ url: `${base}/mcp`, urlType: 'STREAMABLEHTTP', headers }),
  );
  const row = {
    id: randomUUID(),
    tenantId: TENANT,
    agentId: AGENT,
    gptmakerMcpId: null,
    name: 'ERP',
    description: 'Pedidos',
    url: `${base}/mcp`,
    urlType: 'STREAMABLEHTTP',
    authType: 'HEADERS',
    headersEncrypted: JSON.stringify(headers),
    disabledTools: [] as string[],
    toolsSnapshot: tools,
    toolsTruncated: false,
    status: 'CONNECTED',
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as McpConnectionRow;
  const runtime = new McpRuntimeService(
    { list: async (t: string, a: string) => (t === TENANT && a === AGENT ? [row] : []) } as never,
    client,
    {} as never,
  );
  const chain = {
    from: () => chain,
    innerJoin: () => chain,
    where: () => chain,
    orderBy: async () => [],
  };
  const toolbox = new EngineToolboxService(
    { select: () => chain } as unknown as Database,
    {} as IntentionRunner,
    {} as ApiIntentionCaller,
    { callerFor: async () => ({ status: 'disabled' }) } as unknown as CrmToolsService,
    { record: async () => undefined } as unknown as ToolCallRepository,
    undefined,
    runtime,
  );
  return { toolbox, row };
}

describe('motor interno com servidor MCP de verdade', () => {
  it('oferece a ferramenta ao modelo, executa no servidor do cliente e devolve o resultado', async () => {
    const { toolbox, row } = await toolboxFor({ Authorization: TOKEN });
    const [tool] = await toolbox.definitions(input);
    expect(tool!.function.name).toBe('mcp_erp_consultar_pedido');
    expect(tool!.function.parameters).toMatchObject({ required: ['pedido'] });

    const before = calls;
    const result = await toolbox.run(
      {
        id: 'c1',
        type: 'function',
        function: { name: tool!.function.name, arguments: '{"pedido":"42"}' },
      },
      input,
    );

    expect(calls).toBeGreaterThan(before);
    expect(result).toMatchObject({
      content: 'pedido 42: enviado',
      reusable: false,
      trace: { kind: 'mcp', name: 'mcp_erp_consultar_pedido', outcome: 'ok' },
    });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    expect(row.disabledTools).toEqual([]);
  });

  it('cabeçalho que o servidor recusa: o modelo recebe indisponível, sem o segredo', async () => {
    const { toolbox, row } = await toolboxFor({ Authorization: TOKEN });
    const [tool] = await toolbox.definitions(input);
    // Token revogado no servidor do cliente depois do cadastro.
    row.headersEncrypted = JSON.stringify({ Authorization: 'Bearer revogado' });

    const result = await toolbox.run(
      {
        id: 'c2',
        type: 'function',
        function: { name: tool!.function.name, arguments: '{"pedido":"1"}' },
      },
      input,
    );

    expect(result.trace).toMatchObject({ kind: 'mcp', outcome: 'unavailable' });
    expect(result.content).toContain('não está disponível');
    expect(result.content).not.toMatch(/revogado|segredo|https?:/);
  });

  it('ferramenta desativada pelo administrador deixa de ser oferecida e de executar', async () => {
    const { toolbox, row } = await toolboxFor({ Authorization: TOKEN });
    const [tool] = await toolbox.definitions(input);
    row.disabledTools = ['consultar pedido'];

    expect(await toolbox.definitions(input)).toEqual([]);
    const before = calls;
    const result = await toolbox.run(
      {
        id: 'c3',
        type: 'function',
        function: { name: tool!.function.name, arguments: '{"pedido":"1"}' },
      },
      input,
    );

    expect(result.trace).toMatchObject({ kind: 'unknown', outcome: 'not_found' });
    expect(calls).toBe(before);
  });
});
