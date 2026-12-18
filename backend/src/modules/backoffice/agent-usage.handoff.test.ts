import { describe, expect, it } from 'vitest';
import { buildAgentUsage } from './agent-usage';

describe('uso do agente com resumo de transferência', () => {
  it('soma o custo sem contar como resposta', () => {
    const row = { date: '2026-12-17', promptTokens: 100, completionTokens: 10 };
    const { totals } = buildAgentUsage({
      from: '2026-12-17',
      to: '2026-12-17',
      usage: [
        { ...row, source: 'channel', responses: 2, costUsd: 0.5 },
        { ...row, source: 'handoff_note', responses: 1, costUsd: 0.25 },
      ],
      credits: [],
      rates: { usdBrl: 5, creditValueBrl: 1 },
    });
    expect(totals).toMatchObject({ responses: 2, costUsd: 0.75, credits: 0 });
  });
});
