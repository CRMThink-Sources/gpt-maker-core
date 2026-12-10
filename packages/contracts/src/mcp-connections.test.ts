import { describe, expect, it } from 'vitest';
import { mcpConnectionInputSchemaFor, mcpUrlProblem } from './mcp-connections';

const base = {
  name: 'ERP',
  description: 'Consulta pedidos',
  url: 'https://mcp.exemplo.com/mcp',
  urlType: 'STREAMABLEHTTP',
  authType: 'HEADERS',
  headers: [{ name: 'Authorization', value: 'Bearer x' }],
};

describe('mcpUrlProblem', () => {
  it.each([
    ['https://mcp.exemplo.com/mcp', false, null],
    ['http://mcp.exemplo.com/mcp', false, 'https'],
    ['https://localhost/mcp', false, 'local'],
    ['https://127.0.0.1/mcp', false, 'local'],
    ['https://10.1.2.3/mcp', false, 'local'],
    ['https://172.20.0.5/mcp', false, 'local'],
    ['https://192.168.0.9/mcp', false, 'local'],
    ['https://169.254.169.254/x', false, 'local'],
    ['https://[::1]/mcp', false, 'local'],
    ['https://intranet.local/mcp', false, 'local'],
    ['http://localhost:4000/mcp', true, null],
    ['não é url', false, 'inválida'],
    ['https://user:senha@mcp.exemplo.com/mcp', false, 'usuário e senha'],
    ['https://mcp.exemplo.com/mcp?token=abc', false, 'token ou chave'],
    ['https://mcp.exemplo.com/mcp?x=1&api_key=abc', false, 'token ou chave'],
    ['https://mcp.exemplo.com/mcp?v=2', false, null],
    ['https://[::ffff:127.0.0.1]/mcp', false, 'local'],
    ['https://127.1/mcp', false, 'local'],
    ['https://0x7f.0.0.1/mcp', false, 'local'],
    ['https://2130706433/mcp', false, 'local'],
    ['https://100.64.0.1/mcp', false, 'local'],
    ['https://localhost./mcp', false, 'local'],
    ['https://[fe90::1]/mcp', false, 'local'],
    ['https://127.0.0.1\\@evil.com/mcp', false, 'inválida'],
    ['https://8.8.8.8/mcp', false, null],
  ])('%s (allowHttp=%s)', (url, allowHttp, esperado) => {
    const problem = mcpUrlProblem(url, allowHttp);
    if (esperado === null) expect(problem).toBeNull();
    else expect(problem).toContain(esperado);
  });
});

describe('mcpConnectionInputSchemaFor', () => {
  const schema = mcpConnectionInputSchemaFor(false);

  it('aceita conexão válida', () => {
    expect(schema.safeParse(base).success).toBe(true);
  });

  it('aceita OAuth sem cabeçalhos (quem recusa no agente do GPTMaker é o service)', () => {
    const r = schema.safeParse({ ...base, authType: 'OAUTH', headers: [] });
    expect(r.success).toBe(true);
    expect(r.data?.authType).toBe('OAUTH');
  });

  it('recusa OAuth com cabeçalhos', () => {
    const r = schema.safeParse({ ...base, authType: 'OAUTH' });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain('OAuth');
  });

  it('OAuth segue a mesma regra de URL (https, sem destino interno)', () => {
    const r = schema.safeParse({
      ...base,
      authType: 'OAUTH',
      headers: [],
      url: 'https://10.0.0.5/mcp',
    });
    expect(r.success).toBe(false);
  });

  it('recusa cabeçalhos repetidos e cabeçalhos sem autenticação por cabeçalho', () => {
    const dup = schema.safeParse({
      ...base,
      headers: [base.headers[0], { name: 'authorization' }],
    });
    expect(dup.success).toBe(false);
    expect(schema.safeParse({ ...base, authType: 'NO_OAUTH' }).success).toBe(false);
  });

  it('recusa nome de cabeçalho inválido', () => {
    const r = schema.safeParse({ ...base, headers: [{ name: 'X Ruim', value: 'a' }] });
    expect(r.success).toBe(false);
  });
});
