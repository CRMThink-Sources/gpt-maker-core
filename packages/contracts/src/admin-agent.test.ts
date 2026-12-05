import { describe, expect, it } from 'vitest';
import { AGENT_USAGE_MAX_DAYS, adminAgentUsageQuerySchema } from './admin-agent';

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
