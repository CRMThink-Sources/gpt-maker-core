import { describe, expect, it } from 'vitest';
import { buildAgentUsage } from './agent-usage';

const rates = { usdBrl: 5, creditValueBrl: 0.1 };
const base = { from: '2026-12-01', to: '2026-12-04', rates };

describe('uso, custo e margem do agente', () => {
  it('soma por dia, converte o custo e calcula a margem', () => {
    const result = buildAgentUsage({
      ...base,
      usage: [
        {
          date: '2026-12-02',
          source: 'channel',
          responses: 10,
          promptTokens: 30000,
          completionTokens: 5000,
          costUsd: 0.2,
        },
      ],
      credits: [{ date: '2026-12-02', credits: 20 }],
    });
    expect(result.days).toEqual([
      {
        date: '2026-12-02',
        responses: 10,
        promptTokens: 30000,
        completionTokens: 5000,
        costUsd: 0.2,
        costBrl: 1,
        credits: 20,
        creditsValueBrl: 2,
        marginBrl: 1,
      },
    ]);
    expect(result.totals.marginBrl).toBe(1);
  });

  it('separa o teste e não o conta na margem nem nos totais', () => {
    const result = buildAgentUsage({
      ...base,
      usage: [
        {
          date: '2026-12-02',
          source: 'channel',
          responses: 2,
          promptTokens: 100,
          completionTokens: 50,
          costUsd: 0.1,
        },
        {
          date: '2026-12-02',
          source: 'test',
          responses: 3,
          promptTokens: 300,
          completionTokens: 90,
          costUsd: 0.3,
        },
      ],
      credits: [{ date: '2026-12-02', credits: 4 }],
    });
    expect(result.test).toEqual({
      responses: 3,
      promptTokens: 300,
      completionTokens: 90,
      costUsd: 0.3,
      costBrl: 1.5,
    });
    expect(result.totals.responses).toBe(2);
    expect(result.totals.costUsd).toBe(0.1);
    expect(result.totals.marginBrl).toBe(-0.1);
  });

  it('ordena os dias e soma o total', () => {
    const result = buildAgentUsage({
      ...base,
      usage: [
        {
          date: '2026-12-03',
          source: 'channel',
          responses: 1,
          promptTokens: 1,
          completionTokens: 1,
          costUsd: 0.01,
        },
        {
          date: '2026-12-01',
          source: 'channel',
          responses: 2,
          promptTokens: 2,
          completionTokens: 2,
          costUsd: 0.02,
        },
      ],
      credits: [],
    });
    expect(result.days.map((d) => d.date)).toEqual(['2026-12-01', '2026-12-03']);
    expect(result.totals.responses).toBe(3);
    expect(result.totals.costUsd).toBe(0.03);
  });

  it('inclui dia com créditos debitados mesmo sem uso medido', () => {
    const result = buildAgentUsage({
      ...base,
      usage: [],
      credits: [{ date: '2026-12-02', credits: 5 }],
    });
    expect(result.days).toHaveLength(1);
    expect(result.days[0]).toMatchObject({
      responses: 0,
      credits: 5,
      creditsValueBrl: 0.5,
      marginBrl: 0.5,
    });
  });

  it('período sem movimento devolve tudo zerado, sem erro', () => {
    const result = buildAgentUsage({ ...base, usage: [], credits: [] });
    expect(result.days).toEqual([]);
    expect(result.totals.responses).toBe(0);
    expect(result.totals.marginBrl).toBe(0);
    expect(result.test.responses).toBe(0);
  });
});
