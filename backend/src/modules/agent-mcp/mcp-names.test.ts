import { describe, expect, it } from 'vitest';
import { MCP_NAME_MAX, mcpToolName } from './mcp-names';

const conn = (name: string, id = '11111111-1111-4111-8111-111111111111') => ({ id, name });

describe('mcpToolName', () => {
  it('monta mcp_<conexão>_<ferramenta> em minúsculas, sem acento nem símbolo', () => {
    expect(mcpToolName(conn('ERP Açaí'), 'Consultar Pedido!', new Set())).toBe(
      'mcp_erp_acai_consultar_pedido',
    );
  });

  it('só usa caracteres aceitos pelo provedor e no máximo 64', () => {
    const name = mcpToolName(
      conn('x'.repeat(100)),
      '日本語 ferramenta ' + 'y'.repeat(200),
      new Set(),
    );

    expect(name).toMatch(/^[a-z0-9_]{1,64}$/);
    expect(name.length).toBeLessThanOrEqual(MCP_NAME_MAX);
  });

  it('nomes sem texto aproveitável ainda geram um nome válido', () => {
    expect(mcpToolName(conn('!!!'), '???', new Set())).toBe('mcp_servidor_ferramenta');
  });

  it('colisão ganha um sufixo derivado do id e continua válida', () => {
    const taken = new Set<string>();
    const a = mcpToolName(conn('ERP', 'a'), 'consultar', taken);
    const b = mcpToolName(conn('ERP', 'b'), 'consultar', taken);
    const c = mcpToolName(conn('ERP', 'b'), 'consultar', taken);

    expect(new Set([a, b, c]).size).toBe(3);
    expect(b).toMatch(/^mcp_erp_consultar_[0-9a-f]{6}$/);
    for (const name of [a, b, c]) expect(name).toMatch(/^[a-z0-9_]{1,64}$/);
  });

  it('o sufixo cabe mesmo quando o nome base já tem 64 caracteres', () => {
    const taken = new Set<string>();
    const base = mcpToolName(conn('a'.repeat(16)), 'b'.repeat(36), taken);
    const again = mcpToolName(conn('a'.repeat(16), 'outro'), 'b'.repeat(36), taken);

    expect(again).not.toBe(base);
    expect(again.length).toBeLessThanOrEqual(MCP_NAME_MAX);
  });

  it('respeita nomes já reservados (intenções e CRM)', () => {
    const taken = new Set(['mcp_erp_consultar']);

    const name = mcpToolName(conn('ERP'), 'consultar', taken);

    expect(name).not.toBe('mcp_erp_consultar');
    expect(taken.has(name)).toBe(true);
  });
});
