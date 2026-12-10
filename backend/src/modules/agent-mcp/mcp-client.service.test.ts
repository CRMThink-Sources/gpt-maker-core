import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createGuardedFetch } from '../../shared/http/guarded-fetch';
import { McpClientError, McpClientService, type McpTarget } from './mcp-client.service';

const TOKEN = 'Bearer segredo-do-cliente';

function echoServer(): McpServer {
  const server = new McpServer({ name: 'eco', version: '1.0.0' });
  server.registerTool(
    'eco',
    { description: 'Devolve o texto', inputSchema: { texto: z.string() } },
    ({ texto }) => ({ content: [{ type: 'text' as const, text: `eco: ${texto}` }] }),
  );
  server.registerTool('falha', { description: 'Sempre falha' }, () => ({
    isError: true,
    content: [{ type: 'text' as const, text: 'erro interno do servidor do cliente' }],
  }));
  return server;
}

let server: http.Server;
let base: string;
const sessions = new Map<string, SSEServerTransport>();
const seenAuth: (string | undefined)[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/hang') return; // nunca responde
    seenAuth.push(req.headers.authorization);
    // O servidor exige o cabeçalho de autenticação em tudo.
    if (req.headers.authorization !== TOKEN) {
      res.writeHead(401, { 'content-type': 'text/plain' }).end(`negado para ${TOKEN}`);
      return;
    }
    if (url.pathname === '/mcp' && req.method === 'POST') {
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
      sessions.set(transport.sessionId, transport);
      res.on('close', () => sessions.delete(transport.sessionId));
      void echoServer().connect(transport);
      return;
    }
    if (url.pathname === '/messages' && req.method === 'POST') {
      const transport = sessions.get(url.searchParams.get('sessionId') ?? '');
      if (!transport) return void res.writeHead(404).end();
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

/** Loopback liberado só para falar com o servidor do teste (`true` = proibido). */
const allowLoopback = (address: string) => address === '10.0.0.1';
const service = (timeoutMs = 5000) =>
  new McpClientService({ fetch: createGuardedFetch({ isBlocked: allowLoopback }), timeoutMs });

const target = (over: Partial<McpTarget> = {}): McpTarget => ({
  url: `${base}/mcp`,
  urlType: 'STREAMABLEHTTP',
  headers: { Authorization: TOKEN },
  ...over,
});

/** Função, porque `base` só existe depois do `beforeAll`. */
const transports: [string, () => Partial<McpTarget>][] = [
  ['Streamable HTTP', () => ({})],
  ['SSE', () => ({ url: `${base}/sse`, urlType: 'SSE' })],
];

describe('McpClientService', () => {
  describe.each(transports)('%s', (_nome, overrides) => {
    const over = () => overrides();
    it('lista as ferramentas do servidor com o cabeçalho do cliente', async () => {
      const tools = await service().listTools(target(over()));

      expect(tools.map((tool) => tool.name).sort()).toEqual(['eco', 'falha']);
      const eco = tools.find((tool) => tool.name === 'eco');
      expect(eco?.description).toBe('Devolve o texto');
      expect(eco?.inputSchema).toMatchObject({ type: 'object', required: ['texto'] });
    });

    it('chama a ferramenta e devolve o resultado', async () => {
      const result = await service().callTool(target(over()), 'eco', { texto: 'oi' });

      expect(result.content).toEqual([{ type: 'text', text: 'eco: oi' }]);
    });

    it('devolve o erro da ferramenta sem lançar', async () => {
      const result = await service().callTool(target(over()), 'falha', {});

      expect(result.isError).toBe(true);
    });

    it('cabeçalho recusado vira UNAUTHORIZED sem repetir o segredo', async () => {
      const error = await service()
        .listTools(target({ ...over(), headers: { Authorization: 'Bearer errado' } }))
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(McpClientError);
      expect((error as McpClientError).kind).toBe('UNAUTHORIZED');
      const text = `${(error as Error).message} ${JSON.stringify(error)}`;
      expect(text).not.toContain('errado');
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain(base);
    });
  });

  it('destino interno não conecta (regra padrão) e não abre conexão', async () => {
    seenAuth.length = 0;
    const strict = new McpClientService({ fetch: createGuardedFetch(), timeoutMs: 5000 });

    const error = await strict.listTools(target()).catch((e: unknown) => e);

    expect((error as McpClientError).kind).toBe('BLOCKED');
    expect(seenAuth).toHaveLength(0);
  });

  it('servidor que não responde estoura o tempo', async () => {
    const error = await service(150)
      .listTools(target({ url: `${base}/hang` }))
      .catch((e: unknown) => e);

    expect((error as McpClientError).kind).toBe('TIMEOUT');
  });

  it('cancelamento de quem chama também interrompe', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);

    const error = await service()
      .listTools(target({ url: `${base}/hang` }), { signal: controller.signal })
      .catch((e: unknown) => e);

    expect((error as McpClientError).kind).toBe('TIMEOUT');
  });

  it('servidor fora do ar vira UNREACHABLE', async () => {
    const error = await service()
      .listTools(target({ url: 'http://127.0.0.1:1/mcp' }))
      .catch((e: unknown) => e);

    expect((error as McpClientError).kind).toBe('UNREACHABLE');
  });

  it('valor de cabeçalho com quebra de linha não injeta outro cabeçalho', async () => {
    seenAuth.length = 0;

    await service()
      .listTools(target({ headers: { Authorization: `${TOKEN}\r\nX-Injetado: 1` } }))
      .catch(() => undefined);

    expect(seenAuth.every((value) => value !== undefined && !value.includes('\n'))).toBe(true);
  });
});
