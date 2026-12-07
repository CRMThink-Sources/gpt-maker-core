import { describe, expect, it } from 'vitest';
import {
  AGENT_USAGE_MAX_DAYS,
  TOOL_CALLS_DEFAULT_LIMIT,
  TOOL_CALLS_MAX_LIMIT,
  TOOL_CALL_OUTCOMES,
  adminAgentToolCallsQuerySchema,
  adminAgentUsageQuerySchema,
} from './admin-agent';

describe('consulta de uso do agente (contrato)', () => {
  it('aceita sem período (vale o padrão do backend)', () => {
    expect(adminAgentUsageQuerySchema.safeParse({}).success).toBe(true);
  });

  it('aceita um período válido, inclusive de um dia só', () => {
    expect(
      adminAgentUsageQuerySchema.safeParse({ from: '2026-12-01', to: '2026-12-04' }).success,
    ).toBe(true);
    expect(
      adminAgentUsageQuerySchema.safeParse({ from: '2026-12-04', to: '2026-12-04' }).success,
    ).toBe(true);
  });

  it.each(['04/12/2026', '2026-12-4', '2026-12-04T00:00:00Z', 'ontem'])(
    'recusa a data %s fora do formato AAAA-MM-DD',
    (from) => {
      expect(adminAgentUsageQuerySchema.safeParse({ from }).success).toBe(false);
    },
  );

  it('recusa data inicial depois da final', () => {
    expect(
      adminAgentUsageQuerySchema.safeParse({ from: '2026-12-05', to: '2026-12-04' }).success,
    ).toBe(false);
  });

  it('recusa período acima do máximo e aceita o limite', () => {
    expect(
      adminAgentUsageQuerySchema.safeParse({ from: '2026-01-01', to: '2026-12-04' }).success,
    ).toBe(false);
    const from = '2026-01-01';
    const last = new Date(Date.parse(from) + (AGENT_USAGE_MAX_DAYS - 1) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    expect(adminAgentUsageQuerySchema.safeParse({ from, to: last }).success).toBe(true);
  });
});

describe('consulta das chamadas de ferramenta (contrato)', () => {
  it('sem nada informado, vale o limite padrão', () => {
    const parsed = adminAgentToolCallsQuerySchema.parse({});
    expect(parsed.limit).toBe(TOOL_CALLS_DEFAULT_LIMIT);
  });

  it('lê o limite vindo como texto da query string e aceita os extremos', () => {
    expect(adminAgentToolCallsQuerySchema.parse({ limit: '25' }).limit).toBe(25);
    expect(adminAgentToolCallsQuerySchema.safeParse({ limit: '1' }).success).toBe(true);
    expect(
      adminAgentToolCallsQuerySchema.safeParse({ limit: String(TOOL_CALLS_MAX_LIMIT) }).success,
    ).toBe(true);
  });

  it.each(['0', '-1', '201', '1.5', 'muitos'])('recusa o limite %s', (limit) => {
    expect(adminAgentToolCallsQuerySchema.safeParse({ limit }).success).toBe(false);
  });

  it('aceita os filtros conhecidos e recusa valores fora do conjunto', () => {
    expect(
      adminAgentToolCallsQuerySchema.safeParse({
        kind: 'bitrix',
        outcome: 'failed',
        source: 'test',
      }).success,
    ).toBe(true);
    expect(adminAgentToolCallsQuerySchema.safeParse({ kind: 'sql' }).success).toBe(false);
    expect(adminAgentToolCallsQuerySchema.safeParse({ outcome: 'quebrou' }).success).toBe(false);
    expect(adminAgentToolCallsQuerySchema.safeParse({ source: 'producao' }).success).toBe(false);
  });

  it('recusa período invertido ou acima do máximo e cursor exagerado', () => {
    expect(
      adminAgentToolCallsQuerySchema.safeParse({ from: '2026-12-05', to: '2026-12-04' }).success,
    ).toBe(false);
    expect(
      adminAgentToolCallsQuerySchema.safeParse({ from: '2026-01-01', to: '2026-12-04' }).success,
    ).toBe(false);
    expect(adminAgentToolCallsQuerySchema.safeParse({ cursor: 'x'.repeat(301) }).success).toBe(
      false,
    );
    expect(adminAgentToolCallsQuerySchema.safeParse({ cursor: '' }).success).toBe(false);
  });

  it('o conjunto de resultados cobre os do motor', () => {
    expect([...TOOL_CALL_OUTCOMES].sort()).toEqual(
      [
        'failed',
        'invalid',
        'not_found',
        'not_identified',
        'ok',
        'rate_limited',
        'simulated',
        'timeout',
        'unavailable',
      ].sort(),
    );
  });
});
