import { describe, expect, it } from 'vitest';
import {
  buildSnapshot,
  MCP_DESCRIPTION_MAX,
  MCP_INPUT_SCHEMA_MAX,
  MCP_MAX_TOOLS_PER_CONNECTION,
  nextDisabledTools,
} from './mcp-tools';

const tool = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  inputSchema: { type: 'object', properties: { a: { type: 'string' } } },
  ...extra,
});

describe('buildSnapshot', () => {
  it('guarda nome, descrição e esquema de entrada', () => {
    const { tools, truncated } = buildSnapshot([tool('eco', { description: ' Devolve o texto ' })]);

    expect(truncated).toBe(false);
    expect(tools).toEqual([
      {
        name: 'eco',
        description: 'Devolve o texto',
        inputSchema: { type: 'object', properties: { a: { type: 'string' } } },
        notice: null,
      },
    ]);
  });

  it('descarta nome vazio e repetido', () => {
    const { tools } = buildSnapshot([tool('a'), tool('a'), tool('  '), tool('b')]);

    expect(tools.map((t) => t.name)).toEqual(['a', 'b']);
  });

  it('só as 50 primeiras entram e o corte é avisado', () => {
    const many = Array.from({ length: MCP_MAX_TOOLS_PER_CONNECTION + 5 }, (_, i) => tool(`t${i}`));

    const { tools, truncated } = buildSnapshot(many);

    expect(tools).toHaveLength(MCP_MAX_TOOLS_PER_CONNECTION);
    expect(truncated).toBe(true);
  });

  it('corta a descrição em 1 KB', () => {
    const { tools } = buildSnapshot([tool('a', { description: 'x'.repeat(5000) })]);

    expect(tools[0]!.description).toHaveLength(MCP_DESCRIPTION_MAX);
  });

  it('esquema grande demais entra sem esquema e sinalizado', () => {
    const huge = {
      type: 'object',
      properties: { a: { type: 'string', description: 'x'.repeat(MCP_INPUT_SCHEMA_MAX) } },
    };

    const { tools } = buildSnapshot([tool('a', { inputSchema: huge })]);

    expect(tools[0]).toMatchObject({
      notice: 'schema_too_large',
      inputSchema: { type: 'object', properties: {} },
    });
  });

  it('esquema ausente ou inválido vira objeto vazio', () => {
    const { tools } = buildSnapshot([{ name: 'a' }, { name: 'b', inputSchema: 'x' }]);

    expect(tools.map((t) => t.inputSchema)).toEqual([
      { type: 'object', properties: {} },
      { type: 'object', properties: {} },
    ]);
  });
});

describe('nextDisabledTools', () => {
  const snap = (name: string, notice: 'schema_too_large' | null = null) => ({
    name,
    description: null,
    inputSchema: {},
    notice,
  });

  it('preserva a escolha, deixa as novas inativas e tira as que sumiram', () => {
    const previous = [snap('a'), snap('b'), snap('velha')];
    const next = [snap('a'), snap('b'), snap('nova')];

    // `b` estava desativada; `velha` sumiu; `nova` entra inativa; `a` segue ativa.
    expect(nextDisabledTools(previous, ['b', 'velha'], next)).toEqual(['b', 'nova']);
  });

  it('a ferramenta sinalizada por limite fica sempre inativa', () => {
    const previous = [snap('a')];

    expect(nextDisabledTools(previous, [], [snap('a', 'schema_too_large')])).toEqual(['a']);
  });
});
