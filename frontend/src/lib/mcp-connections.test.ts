import { describe, expect, it } from 'vitest';
import { buildMcpBody } from './mcp-connections';

const form = {
  name: ' ERP ',
  description: ' Pedidos ',
  url: ' https://mcp.exemplo.com/mcp ',
  urlType: 'STREAMABLEHTTP' as const,
  headers: [] as { name: string; value: string }[],
};

describe('buildMcpBody', () => {
  it('sem cabeçalhos usa NO_OAUTH e limpa os espaços', () => {
    expect(buildMcpBody(form)).toEqual({
      name: 'ERP',
      description: 'Pedidos',
      url: 'https://mcp.exemplo.com/mcp',
      urlType: 'STREAMABLEHTTP',
      authType: 'NO_OAUTH',
      headers: [],
    });
  });

  it('cabeçalho com valor vai com o valor; sem valor, só o nome (mantém o atual)', () => {
    const body = buildMcpBody({
      ...form,
      headers: [
        { name: 'Authorization', value: '' },
        { name: 'X-Api-Key', value: 'abc' },
        { name: '  ', value: 'ignorado' },
      ],
    });
    expect(body.authType).toBe('HEADERS');
    expect(body.headers).toEqual([{ name: 'Authorization' }, { name: 'X-Api-Key', value: 'abc' }]);
  });
});
