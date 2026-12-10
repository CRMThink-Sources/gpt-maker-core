import { describe, expect, it, vi } from 'vitest';
import { DbOAuthProvider, hashState, isSecure, OAUTH_STATE_TTL_MS } from './mcp-oauth.provider';

function setup() {
  const store: Record<string, unknown> = {};
  const repo = {
    patch: vi.fn(async (_t: string, _c: string, p: Record<string, unknown>) => {
      Object.assign(store, p);
    }),
    find: vi.fn(async () => store),
  };
  const now = new Date('2026-12-09T12:00:00Z');
  const provider = new DbOAuthProvider(repo as never, {
    tenantId: 't1',
    connectionId: 'c1',
    redirectUrl: 'https://api.exemplo.com/oauth/mcp/callback',
    openerOrigin: 'https://app.exemplo.com',
    now: () => now,
  });
  return { provider, repo, store, now };
}

describe('DbOAuthProvider', () => {
  it('state aleatório: guarda só o hash, validade de 30 min e a origem do portal', async () => {
    const { provider, store, now } = setup();

    const a = await provider.state();
    const b = await provider.state();

    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(store.stateHash).toBe(hashState(b));
    expect(JSON.stringify(store)).not.toContain(b);
    expect(store.stateExpiresAt).toEqual(new Date(now.getTime() + OAUTH_STATE_TTL_MS));
    expect(store).toMatchObject({ consumed: false, openerOrigin: 'https://app.exemplo.com' });
  });

  it('cliente público com PKCE e o redirecionamento fixo', () => {
    const { provider } = setup();

    expect(provider.redirectUrl).toBe('https://api.exemplo.com/oauth/mcp/callback');
    expect(provider.clientMetadata).toMatchObject({
      redirect_uris: ['https://api.exemplo.com/oauth/mcp/callback'],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
    });
  });

  it('guarda e devolve tokens, calculando o vencimento', async () => {
    const { provider, store, now } = setup();
    store.tokensEncrypted = null;

    await provider.saveTokens({ access_token: 'a', token_type: 'Bearer', expires_in: 3600 });
    store.tokensEncrypted = JSON.stringify({ access_token: 'a', token_type: 'Bearer' });

    expect(store.accessExpiresAt).toEqual(new Date(now.getTime() + 3_600_000));
    expect(await provider.tokens()).toMatchObject({ access_token: 'a' });
  });

  it('sem verificador PKCE, falha em vez de seguir', async () => {
    const { provider } = setup();

    await expect(provider.codeVerifier()).rejects.toThrow();
  });

  it('invalidar tokens apaga só os tokens', async () => {
    const { provider, store } = setup();
    store.clientInfoEncrypted = 'cliente';
    store.tokensEncrypted = 'tokens';

    await provider.invalidateCredentials('tokens');

    expect(store.tokensEncrypted).toBeNull();
    expect(store.clientInfoEncrypted).toBe('cliente');
  });

  it('endereço de revogação só é guardado se for https', async () => {
    const { provider, store } = setup();

    await provider.saveDiscoveryState({
      authorizationServerMetadata: { revocation_endpoint: 'http://auth.exemplo.com/revoke' },
    } as never);
    expect(store.revocationEndpoint).toBeUndefined();

    await provider.saveDiscoveryState({
      authorizationServerMetadata: { revocation_endpoint: 'https://auth.exemplo.com/revoke' },
    } as never);
    expect(store.revocationEndpoint).toBe('https://auth.exemplo.com/revoke');
  });
});

describe('isSecure', () => {
  it.each([
    ['https://a.com', false, true],
    ['http://a.com', false, false],
    ['http://localhost:1', true, true],
    ['javascript:alert(1)', true, false],
    ['lixo', true, false],
  ])('%s (http permitido: %s) → %s', (url, allowHttp, expected) => {
    expect(isSecure(url, allowHttp)).toBe(expected);
  });
});
