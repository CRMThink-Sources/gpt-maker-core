import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildMcpBody, listenMcpOAuth } from './mcp-connections';

const API = 'https://api.exemplo.com';
const form = {
  name: ' ERP ',
  description: ' Pedidos ',
  url: ' https://mcp.exemplo.com/mcp ',
  urlType: 'STREAMABLEHTTP' as const,
  headers: [{ name: 'Authorization', value: 'x' }],
};

afterEach(() => vi.restoreAllMocks());

describe('buildMcpBody com OAuth', () => {
  it('manda authType OAUTH e ignora cabeçalhos', () => {
    expect(buildMcpBody({ ...form, oauth: true })).toEqual({
      name: 'ERP',
      description: 'Pedidos',
      url: 'https://mcp.exemplo.com/mcp',
      urlType: 'STREAMABLEHTTP',
      authType: 'OAUTH',
      headers: [],
    });
  });

  it('sem OAuth segue como cabeçalhos', () => {
    expect(buildMcpBody(form).authType).toBe('HEADERS');
  });
});

describe('listenMcpOAuth', () => {
  const popup = {} as Window;
  const send = (init: { origin: string; source: unknown; data: unknown }) =>
    window.dispatchEvent(new MessageEvent('message', init as MessageEventInit));

  it('aceita o aviso da API vindo da janela aberta', () => {
    const onResult = vi.fn();
    const stop = listenMcpOAuth(popup, API, onResult);

    send({ origin: API, source: popup, data: { type: 'mcp-oauth', status: 'connected' } });
    send({ origin: API, source: popup, data: { type: 'mcp-oauth', status: 'failed' } });

    expect(onResult.mock.calls).toEqual([['connected'], ['failed']]);
    stop();
  });

  it.each([
    ['origem diferente', { origin: 'https://evil.com', source: popup }],
    ['janela diferente', { origin: API, source: {} }],
  ])('ignora mensagem de %s', (_nome, base) => {
    const onResult = vi.fn();
    const stop = listenMcpOAuth(popup, API, onResult);

    send({ ...base, data: { type: 'mcp-oauth', status: 'connected' } });

    expect(onResult).not.toHaveBeenCalled();
    stop();
  });

  it('ignora outros tipos de mensagem e para de escutar ao ser desligado', () => {
    const onResult = vi.fn();
    const stop = listenMcpOAuth(popup, API, onResult);

    send({ origin: API, source: popup, data: { type: 'outra' } });
    stop();
    send({ origin: API, source: popup, data: { type: 'mcp-oauth', status: 'connected' } });

    expect(onResult).not.toHaveBeenCalled();
  });
});
