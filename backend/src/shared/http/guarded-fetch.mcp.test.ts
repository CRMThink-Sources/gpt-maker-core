import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createGuardedFetch } from './guarded-fetch';

/**
 * Spike da tarefa 1.1 de `mcp-no-motor-interno`: o `Client` do SDK roda, nos dois transportes, sobre
 * a `fetch` protegida (sem `undici` nem dependência nova), e a defesa de destino vale também aqui.
 */

function echoServer(): McpServer {
  const server = new McpServer({ name: 'eco', version: '1.0.0' });
  server.registerTool(
    'eco',
    { description: 'Devolve o texto recebido', inputSchema: { texto: z.string() } },
    ({ texto }) => ({ content: [{ type: 'text' as const, text: `eco: ${texto}` }] }),
  );
  return server;
}

let server: http.Server;
let base: string;
const sseSessions = new Map<string, SSEServerTransport>();

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/mcp' && req.method === 'POST') {
      // Sem estado, resposta em fluxo (SSE dentro do POST), como muitos servidores reais.
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      const mcp = echoServer();
      res.on('close', () => {
        void transport.close();
        void mcp.close();
      });
      void mcp.connect(transport).then(() => transport.handleRequest(req, res));
      return;
    }
    if (url.pathname === '/sse' && req.method === 'GET') {
      const transport = new SSEServerTransport('/messages', res);
      sseSessions.set(transport.sessionId, transport);
      res.on('close', () => sseSessions.delete(transport.sessionId));
      void echoServer().connect(transport);
      return;
    }
    if (url.pathname === '/messages' && req.method === 'POST') {
      const transport = sseSessions.get(url.searchParams.get('sessionId') ?? '');
      if (!transport) {
        res.writeHead(404).end();
        return;
      }
      void transport.handlePostMessage(req, res);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** `true` = proibido; só o loopback do servidor de teste fica liberado. */
const allowLoopback = (address: string) => address === '10.0.0.1';

async function listAndCall(client: Client) {
  const { tools } = await client.listTools();
  const result = await client.callTool({ name: 'eco', arguments: { texto: 'oi' } });
  return { names: tools.map((tool) => tool.name), result };
}

describe('Client MCP sobre a fetch protegida', () => {
  it('Streamable HTTP: lista e chama a ferramenta', async () => {
    const fetch = createGuardedFetch({ isBlocked: allowLoopback });
    const client = new Client({ name: 'teste', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { fetch }));

    try {
      const { names, result } = await listAndCall(client);
      expect(names).toEqual(['eco']);
      expect(result.content).toEqual([{ type: 'text', text: 'eco: oi' }]);
    } finally {
      await client.close();
    }
  });

  it('SSE: lista e chama a ferramenta', async () => {
    const fetch = createGuardedFetch({ isBlocked: allowLoopback });
    const client = new Client({ name: 'teste', version: '1.0.0' });
    await client.connect(new SSEClientTransport(new URL(`${base}/sse`), { fetch }));

    try {
      const { names, result } = await listAndCall(client);
      expect(names).toEqual(['eco']);
      expect(result.content).toEqual([{ type: 'text', text: 'eco: oi' }]);
    } finally {
      await client.close();
    }
  });

  it.each([
    [
      'Streamable HTTP',
      (fetch: ReturnType<typeof createGuardedFetch>) =>
        new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { fetch }),
    ],
    [
      'SSE',
      (fetch: ReturnType<typeof createGuardedFetch>) =>
        new SSEClientTransport(new URL(`${base}/sse`), { fetch }),
    ],
  ])('%s: destino interno não conecta', async (_nome, transport) => {
    // Regra padrão: loopback é proibido.
    const fetch = createGuardedFetch();
    const client = new Client({ name: 'teste', version: '1.0.0' });

    await expect(client.connect(transport(fetch))).rejects.toThrow();
    await client.close().catch(() => undefined);
  });
});
