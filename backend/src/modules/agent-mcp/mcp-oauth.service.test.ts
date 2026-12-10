import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InvalidGrantError, ServerError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type { McpConnectionRow } from './agent-mcp.repository';
import type { McpOAuthRow } from './agent-mcp-oauth.repository';
import { McpClientError } from './mcp-client.service';
import { hashState } from './mcp-oauth.provider';

const authMock = vi.hoisted(() => vi.fn());
vi.mock('@modelcontextprotocol/sdk/client/auth.js', () => ({ auth: authMock }));

import { McpOAuthService } from './mcp-oauth.service';

const TENANT = 't1';
const row = {
  id: 'c1',
  tenantId: TENANT,
  agentId: 'a1',
  url: 'https://mcp.exemplo.com/mcp',
  urlType: 'STREAMABLEHTTP',
  authType: 'OAUTH',
  status: 'PENDING_AUTH',
  toolsSnapshot: [],
  disabledTools: [],
} as unknown as McpConnectionRow;

function setup(flow: Partial<McpOAuthRow> = {}) {
  const oauth = {
    ensure: vi.fn(async () => ({})),
    find: vi.fn(async () => ({ tokensEncrypted: '{"access_token":"x"}', ...flow })),
    patch: vi.fn(async () => undefined),
    consumeState: vi.fn(),
    clearFlow: vi.fn(async () => undefined),
    deleteByConnection: vi.fn(async () => undefined),
  };
  const connections = {
    findById: vi.fn(async (t: string, id: string) =>
      t === TENANT && id === 'c1' ? row : undefined,
    ),
    update: vi.fn(async () => row),
  };
  const client = {
    fetch: vi.fn(async () => new Response(null, { status: 200 })),
    listTools: vi.fn(async () => [{ name: 'consultar', inputSchema: { type: 'object' } }]),
  };
  const redis = {
    set: vi.fn(async () => 'OK'),
    exists: vi.fn(async () => 0),
    eval: vi.fn(async () => 1),
  };
  const env = {
    API_PUBLIC_URL: 'https://api.exemplo.com',
    FRONTEND_ORIGINS: ['https://app.exemplo.com'],
    NODE_ENV: 'production',
  };
  const service = new McpOAuthService(
    oauth as never,
    connections as never,
    client as never,
    env as never,
    redis as never,
  );
  return { service, oauth, connections, client, redis };
}

beforeEach(() => {
  authMock.mockReset();
});

describe('McpOAuthService.start', () => {
  it('devolve o endereço de autorização do provedor', async () => {
    const { service } = setup();
    authMock.mockImplementation(async (provider) => {
      provider.redirectToAuthorization(new URL('https://auth.exemplo.com/authorize?x=1'));
      return 'REDIRECT';
    });

    expect(await service.start(row, 'https://app.exemplo.com')).toBe(
      'https://auth.exemplo.com/authorize?x=1',
    );
  });

  it('endereço do provedor que não é https é recusado', async () => {
    const { service, oauth } = setup();
    authMock.mockImplementation(async (provider) => {
      provider.redirectToAuthorization(new URL('http://auth.exemplo.com/authorize'));
      return 'REDIRECT';
    });

    await expect(service.start(row, null)).rejects.toMatchObject({ code: 'MCP_OAUTH_UNAVAILABLE' });
    expect(oauth.clearFlow).toHaveBeenCalled();
  });

  it('servidor sem OAuth: erro genérico, sem detalhe do servidor', async () => {
    const { service } = setup();
    authMock.mockImplementation(async () => {
      throw new Error('discovery falhou em https://interno.local');
    });

    const error = await service.start(row, null).catch((e) => e);

    expect(error.code).toBe('MCP_OAUTH_UNAVAILABLE');
    expect(error.message).not.toContain('interno.local');
  });
});

describe('McpOAuthService.handleCallback', () => {
  const flow = { tenantId: TENANT, connectionId: 'c1', openerOrigin: 'https://app.exemplo.com' };

  it('sem state ou com state desconhecido: inválido, sem tocar em nada', async () => {
    const { service, oauth } = setup();
    oauth.consumeState.mockResolvedValue(undefined);

    expect((await service.handleCallback({ code: 'c' })).reason).toBe('invalid');
    expect((await service.handleCallback({ state: 's', code: 'c' })).reason).toBe('invalid');
    expect(oauth.consumeState).toHaveBeenCalledWith(hashState('s'));
    expect(authMock).not.toHaveBeenCalled();
  });

  it('autorizado: lê as ferramentas, conecta e deixa as novas inativas', async () => {
    const { service, oauth, connections } = setup();
    oauth.consumeState.mockResolvedValue(flow);
    authMock.mockResolvedValue('AUTHORIZED');

    const result = await service.handleCallback({ state: 's', code: 'c' });

    expect(result).toEqual({ reason: 'connected', openerOrigin: 'https://app.exemplo.com' });
    expect(connections.update).toHaveBeenCalledWith(
      TENANT,
      'a1',
      'c1',
      expect.objectContaining({ status: 'CONNECTED', disabledTools: ['consultar'] }),
    );
    expect(oauth.clearFlow).toHaveBeenCalled();
  });

  it('usuário negou: nada é trocado e o fluxo some', async () => {
    const { service, oauth } = setup();
    oauth.consumeState.mockResolvedValue(flow);

    const result = await service.handleCallback({ state: 's', error: 'access_denied' });

    expect(result.reason).toBe('denied');
    expect(authMock).not.toHaveBeenCalled();
    expect(oauth.clearFlow).toHaveBeenCalled();
  });

  it('troca do code recusada: falha, sem expor o motivo', async () => {
    const { service, oauth } = setup();
    oauth.consumeState.mockResolvedValue(flow);
    authMock.mockImplementation(async () => {
      throw new InvalidGrantError('code reutilizado');
    });

    expect((await service.handleCallback({ state: 's', code: 'c' })).reason).toBe('failed');
  });

  it('origem do portal que não é de um frontend configurado não recebe o aviso', async () => {
    const { service, oauth } = setup();
    oauth.consumeState.mockResolvedValue({ ...flow, openerOrigin: 'https://evil.com' });
    authMock.mockResolvedValue('AUTHORIZED');

    expect((await service.handleCallback({ state: 's', code: 'c' })).openerOrigin).toBeNull();
  });

  it('conexão removida no meio do fluxo: inválido', async () => {
    const { service, oauth } = setup();
    oauth.consumeState.mockResolvedValue({ ...flow, connectionId: 'sumiu' });

    expect((await service.handleCallback({ state: 's', code: 'c' })).reason).toBe('invalid');
  });
});

describe('McpOAuthService.ensureFresh', () => {
  it('token válido: não renova', async () => {
    const { service } = setup({ accessExpiresAt: new Date(Date.now() + 3_600_000) });

    await service.ensureFresh(row);

    expect(authMock).not.toHaveBeenCalled();
  });

  it('token perto de vencer: renova uma vez, sob trava', async () => {
    const { service, redis } = setup({ accessExpiresAt: new Date(Date.now() + 1000) });
    authMock.mockResolvedValue('AUTHORIZED');

    await service.ensureFresh(row);

    expect(authMock).toHaveBeenCalledOnce();
    expect(redis.eval).toHaveBeenCalled();
  });

  it('trava ocupada: espera o outro e, se o token continua vencido, não segue', async () => {
    const { service, redis } = setup({ accessExpiresAt: new Date(Date.now() + 1000) });
    redis.set.mockResolvedValue(null as never);

    await expect(service.ensureFresh(row)).rejects.toMatchObject({ kind: 'UNREACHABLE' });
    expect(authMock).not.toHaveBeenCalled();
  });

  it('SDK devolve REDIRECT e os tokens sumiram: pede nova autorização', async () => {
    const { service, connections, oauth } = setup({ accessExpiresAt: new Date(Date.now() + 1000) });
    oauth.find
      .mockResolvedValueOnce({
        tokensEncrypted: '{"refresh_token":"r"}',
        accessExpiresAt: new Date(Date.now() + 1000),
      } as never)
      .mockResolvedValueOnce({
        tokensEncrypted: '{"refresh_token":"r"}',
        accessExpiresAt: new Date(Date.now() + 1000),
      } as never)
      .mockResolvedValue({ tokensEncrypted: null } as never);
    authMock.mockResolvedValue('REDIRECT');

    await expect(service.ensureFresh(row)).rejects.toMatchObject({ kind: 'UNAUTHORIZED' });
    expect(connections.update).toHaveBeenCalledWith(
      TENANT,
      'a1',
      'c1',
      expect.objectContaining({ status: 'REAUTH_REQUIRED' }),
    );
  });

  it('SDK devolve REDIRECT com os tokens intactos (rede): indisponível, estado igual', async () => {
    const { service, connections } = setup({
      tokensEncrypted: '{"refresh_token":"r","access_token":"a"}',
      accessExpiresAt: new Date(Date.now() + 1000),
    });
    authMock.mockResolvedValue('REDIRECT');

    await expect(service.ensureFresh(row)).rejects.toMatchObject({ kind: 'UNREACHABLE' });
    expect(connections.update).not.toHaveBeenCalled();
  });

  it('provedor recusa a renovação: pede nova autorização', async () => {
    const { service, connections } = setup({ accessExpiresAt: new Date(Date.now() + 1000) });
    authMock.mockImplementation(async () => {
      throw new InvalidGrantError('revogado');
    });

    await expect(service.ensureFresh(row)).rejects.toMatchObject({ kind: 'UNAUTHORIZED' });
    expect(connections.update).toHaveBeenCalledWith(
      TENANT,
      'a1',
      'c1',
      expect.objectContaining({ status: 'REAUTH_REQUIRED' }),
    );
  });

  it('erro do servidor do provedor: indisponível e o estado não muda', async () => {
    const { service, connections } = setup({ accessExpiresAt: new Date(Date.now() + 1000) });
    authMock.mockImplementation(async () => {
      throw new ServerError('500');
    });

    const error = await service.ensureFresh(row).catch((e) => e);

    expect(error).toBeInstanceOf(McpClientError);
    expect(error.kind).toBe('UNREACHABLE');
    expect(connections.update).not.toHaveBeenCalled();
  });
});

describe('McpOAuthService.revoke', () => {
  it('chama o endereço de revogação com o token', async () => {
    const { service, client } = setup({
      revocationEndpoint: 'https://auth.exemplo.com/revoke',
      tokensEncrypted: '{"refresh_token":"r1","access_token":"a1"}',
      clientInfoEncrypted: '{"client_id":"cli"}',
    });

    await service.revoke(row);

    expect(client.fetch).toHaveBeenCalledWith(
      'https://auth.exemplo.com/revoke',
      expect.objectContaining({ method: 'POST', body: 'token=r1&client_id=cli' }),
    );
  });

  it('falha na revogação não impede a remoção', async () => {
    const { service, client } = setup({
      revocationEndpoint: 'https://auth.exemplo.com/revoke',
      tokensEncrypted: '{"access_token":"a1"}',
    });
    client.fetch.mockRejectedValue(new Error('fora do ar'));

    await expect(service.revoke(row)).resolves.toBeUndefined();
  });

  it('sem endereço de revogação, não chama ninguém', async () => {
    const { service, client } = setup();

    await service.revoke(row);

    expect(client.fetch).not.toHaveBeenCalled();
  });
});
