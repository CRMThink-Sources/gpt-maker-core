import { createHash, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createGuardedFetch } from '../../shared/http/guarded-fetch';
import type { McpConnectionRow } from './agent-mcp.repository';
import type { McpOAuthRow } from './agent-mcp-oauth.repository';
import { McpClientService } from './mcp-client.service';
import { hashState } from './mcp-oauth.provider';
import { McpOAuthService } from './mcp-oauth.service';

/**
 * OAuth de ponta a ponta com o `auth()` do SDK de verdade contra um servidor local que faz o papel
 * de provedor (descoberta, registro dinâmico, PKCE, token, renovação) e de servidor MCP.
 */

let server: http.Server;
let base: string;
const behavior = { refreshFails: false, tokenCalls: [] as URLSearchParams[], issued: 0 };
const codes = new Map<string, { challenge: string }>();

const readBody = (req: http.IncomingMessage) =>
  new Promise<string>((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data));
  });
const json = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
};

beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', base);
    if (url.pathname === '/.well-known/oauth-protected-resource/mcp') {
      return json(res, 200, { resource: `${base}/mcp`, authorization_servers: [base] });
    }
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return json(res, 200, {
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        registration_endpoint: `${base}/register`,
        revocation_endpoint: `${base}/revoke`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
    }
    if (url.pathname === '/register') {
      const body = JSON.parse(await readBody(req)) as Record<string, unknown>;
      return json(res, 201, { ...body, client_id: 'cli-1' });
    }
    if (url.pathname === '/token') {
      const params = new URLSearchParams(await readBody(req));
      behavior.tokenCalls.push(params);
      if (params.get('grant_type') === 'authorization_code') {
        const issued = codes.get(params.get('code') ?? '');
        const verifier = params.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        if (!issued || issued.challenge !== challenge) {
          return json(res, 400, { error: 'invalid_grant' });
        }
      } else if (behavior.refreshFails) {
        return json(res, 400, { error: 'invalid_grant' });
      }
      behavior.issued++;
      return json(res, 200, {
        access_token: `acc-${behavior.issued}`,
        refresh_token: `ref-${behavior.issued}`,
        token_type: 'Bearer',
        expires_in: 3600,
      });
    }
    if (url.pathname === '/mcp') {
      if (!/^Bearer acc-/.test(req.headers.authorization ?? '')) {
        res.writeHead(401, {
          'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`,
        });
        return void res.end();
      }
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      const mcp = new McpServer({ name: 'eco', version: '1.0.0' });
      mcp.registerTool('consultar', { description: 'x', inputSchema: { id: z.string() } }, () => ({
        content: [{ type: 'text' as const, text: 'ok' }],
      }));
      res.on('close', () => {
        void transport.close();
        void mcp.close();
      });
      await mcp.connect(transport);
      return void transport.handleRequest(req, res);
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

function setup() {
  const TENANT = randomUUID();
  const row = {
    id: randomUUID(),
    tenantId: TENANT,
    agentId: randomUUID(),
    url: `${base}/mcp`,
    urlType: 'STREAMABLEHTTP',
    authType: 'OAUTH',
    status: 'PENDING_AUTH',
    toolsSnapshot: [],
    disabledTools: [],
  } as unknown as McpConnectionRow;
  const store: Record<string, unknown> = {};
  const oauth = {
    ensure: async () => store,
    find: async () => ({ ...store }) as McpOAuthRow,
    patch: async (_t: string, _c: string, p: Record<string, unknown>) =>
      void Object.assign(store, p),
    consumeState: async (hash: string) => {
      if (store.stateHash !== hash || store.consumed) return undefined;
      store.consumed = true;
      return { ...store, tenantId: TENANT, connectionId: row.id } as McpOAuthRow;
    },
    clearFlow: async () =>
      void Object.assign(store, { codeVerifierEncrypted: null, stateHash: null }),
    deleteByConnection: async () => undefined,
  };
  const connections = {
    findById: async () => row,
    update: vi.fn(async (_t: string, _a: string, _i: string, patch: Record<string, unknown>) => {
      Object.assign(row, patch);
      return row;
    }),
  };
  const client = new McpClientService({
    fetch: createGuardedFetch({ isBlocked: () => false }),
    timeoutMs: 5000,
  });
  const redis = { set: async () => 'OK', exists: async () => 0, eval: async () => 1 };
  const service = new McpOAuthService(
    oauth as never,
    connections as never,
    client,
    {
      API_PUBLIC_URL: 'https://api.exemplo.com',
      FRONTEND_ORIGINS: [],
      NODE_ENV: 'development',
    } as never,
    redis as never,
  );
  return { service, row, store, connections };
}

/** Faz o papel do navegador: aprova no provedor e devolve o `code` emitido para o `state`. */
function approve(authUrl: string): { state: string; code: string } {
  const url = new URL(authUrl);
  const code = `code-${randomUUID()}`;
  codes.set(code, { challenge: url.searchParams.get('code_challenge') ?? '' });
  return { state: url.searchParams.get('state') ?? '', code };
}

describe('OAuth MCP com o SDK real', () => {
  it('descobre, registra, autoriza com PKCE, troca o code e lê as ferramentas', async () => {
    const { service, row, store, connections } = setup();

    const authUrl = await service.start(row, null);
    expect(authUrl.startsWith(`${base}/authorize`)).toBe(true);
    const u = new URL(authUrl);
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('redirect_uri')).toBe('https://api.exemplo.com/oauth/mcp/callback');
    expect(store.stateHash).toBe(hashState(u.searchParams.get('state')!));

    const { state, code } = approve(authUrl);
    const result = await service.handleCallback({ state, code });

    expect(result.reason).toBe('connected');
    expect(row.status).toBe('CONNECTED');
    expect(connections.update).toHaveBeenCalledWith(
      row.tenantId,
      row.agentId,
      row.id,
      expect.objectContaining({ toolsSnapshot: [expect.objectContaining({ name: 'consultar' })] }),
    );
    expect(String(store.tokensEncrypted)).toContain('acc-');
    // O mesmo retorno não vale duas vezes.
    expect((await service.handleCallback({ state, code })).reason).toBe('invalid');
  });

  it('code de outro fluxo (PKCE não confere) não conecta', async () => {
    const { service, row } = setup();
    const authUrl = await service.start(row, null);
    const { state } = approve(authUrl);
    codes.set('roubado', { challenge: 'outro' });

    expect((await service.handleCallback({ state, code: 'roubado' })).reason).toBe('failed');
  });

  it('token vencido: renova com o refresh token, sem mudar o estado', async () => {
    const { service, row, store } = setup();
    const { state, code } = approve(await service.start(row, null));
    await service.handleCallback({ state, code });
    store.accessExpiresAt = new Date(Date.now() - 1000);
    const before = behavior.tokenCalls.length;

    await service.ensureFresh(row);

    expect(behavior.tokenCalls.at(-1)?.get('grant_type')).toBe('refresh_token');
    expect(behavior.tokenCalls.length).toBe(before + 1);
    expect(row.status).toBe('CONNECTED');
  });

  it('provedor recusa a renovação: a conexão pede nova autorização', async () => {
    const { service, row, store } = setup();
    const { state, code } = approve(await service.start(row, null));
    await service.handleCallback({ state, code });
    store.accessExpiresAt = new Date(Date.now() - 1000);
    behavior.refreshFails = true;
    try {
      await expect(service.ensureFresh(row)).rejects.toMatchObject({ kind: 'UNAUTHORIZED' });
    } finally {
      behavior.refreshFails = false;
    }

    expect(row.status).toBe('REAUTH_REQUIRED');
  });
});
