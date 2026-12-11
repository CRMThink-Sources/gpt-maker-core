import { describe, expect, it, vi } from 'vitest';
import { McpOAuthController } from './mcp-oauth.controller';

function run(result: { reason: string; openerOrigin: string | null }, count = 1) {
  const oauth = { handleCallback: vi.fn(async () => result) };
  const redis = { set: vi.fn(), incr: vi.fn(async () => count) };
  const controller = new McpOAuthController(oauth as never, redis as never);
  const sent: { status?: number; body?: string; headers: Record<string, string> } = { headers: {} };
  const res = {
    set: (h: Record<string, string>) => Object.assign(sent.headers, h),
    status(code: number) {
      sent.status = code;
      return this;
    },
    type: () => res,
    send: (body: string) => {
      sent.body = body;
    },
  };
  return {
    sent,
    oauth,
    go: (query: { state?: unknown; code?: unknown; error?: unknown } = {}) =>
      controller.callback(
        query.state,
        query.code,
        query.error,
        { ip: '1.2.3.4', headers: {} } as never,
        res as never,
      ),
  };
}

describe('McpOAuthController', () => {
  it('sem cache e sem enviar a URL a terceiros, com CSP restritiva', async () => {
    const { sent, go } = run({ reason: 'connected', openerOrigin: null });

    await go({ state: 's', code: 'c' });

    expect(sent.headers).toMatchObject({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
    expect(sent.headers['Content-Security-Policy']).toContain("default-src 'none'");
  });

  it('avisa só a origem do portal que iniciou e diz apenas se deu certo', async () => {
    const { sent, go } = run({ reason: 'connected', openerOrigin: 'https://app.exemplo.com' });

    await go({ state: 's', code: 'c' });

    expect(sent.body).toContain('postMessage');
    expect(sent.body).toContain('"https://app.exemplo.com"');
    expect(sent.body).toContain('"connected"');
  });

  it('sem origem conferida, a página não envia mensagem nenhuma', async () => {
    const { sent, go } = run({ reason: 'invalid', openerOrigin: null });

    await go({ state: 's' });

    expect(sent.body).not.toContain('postMessage');
  });

  it('não reflete nada da URL na página', async () => {
    const { sent, go } = run({ reason: 'failed', openerOrigin: null });

    await go({ state: '<script>x</script>', code: '<img onerror=1>', error: '"><svg>' });

    expect(sent.body).not.toContain('<script>x');
    expect(sent.body).not.toContain('onerror');
    expect(sent.body).not.toContain('<svg>');
  });

  it('parâmetros que não são texto curto são descartados', async () => {
    const { oauth, go } = run({ reason: 'invalid', openerOrigin: null });

    await go({ state: ['a', 'b'], code: 'x'.repeat(5000) });

    expect(oauth.handleCallback).toHaveBeenCalledWith({
      state: undefined,
      code: undefined,
      error: undefined,
    });
  });

  it('acima do limite por minuto responde 429 sem processar o retorno', async () => {
    const { sent, oauth, go } = run({ reason: 'connected', openerOrigin: null }, 31);

    await go({ state: 's', code: 'c' });

    expect(sent.status).toBe(429);
    expect(oauth.handleCallback).not.toHaveBeenCalled();
  });

  it('Redis fora do ar não derruba o retorno', async () => {
    const oauth = {
      handleCallback: vi.fn(async () => ({ reason: 'connected', openerOrigin: null })),
    };
    const redis = { set: vi.fn(async () => Promise.reject(new Error('redis'))), incr: vi.fn() };
    const controller = new McpOAuthController(oauth as never, redis as never);
    const res = {
      set: vi.fn(),
      status: vi.fn().mockReturnThis(),
      type: vi.fn().mockReturnThis(),
      send: vi.fn(),
    };

    await controller.callback('s', 'c', undefined, { headers: {} } as never, res as never);

    expect(oauth.handleCallback).toHaveBeenCalled();
  });
});
