import { describe, expect, it } from 'vitest';
import { buildAgentUsage, buildAnalysisUsage } from './agent-usage';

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

describe('custo e margem das análises de resposta', () => {
  const day = (
    over: Partial<Parameters<typeof buildAnalysisUsage>[0]['analyses'][number]> = {},
  ) => ({
    date: '2026-12-02',
    analyses: 3,
    partial: 1,
    truncated: 0,
    withoutCost: 0,
    promptTokens: 30000,
    completionTokens: 3000,
    costUsd: 0.3,
    ...over,
  });

  it('soma por dia, converte o custo, calcula margem e custo médio', () => {
    const result = buildAnalysisUsage({
      rates,
      analyses: [day()],
      credits: [{ date: '2026-12-02', credits: 15 }],
    });
    expect(result.days).toEqual([
      {
        date: '2026-12-02',
        analyses: 3,
        partial: 1,
        truncated: 0,
        withoutCost: 0,
        promptTokens: 30000,
        completionTokens: 3000,
        costUsd: 0.3,
        costBrl: 1.5,
        credits: 15,
        creditsValueBrl: 1.5,
        marginBrl: 0,
        avgCostBrl: 0.5,
      },
    ]);
    expect(result.totals.analyses).toBe(3);
  });

  it('análise sem custo informado conta, mas fica fora do custo e da média', () => {
    const { totals } = buildAnalysisUsage({
      rates,
      analyses: [day({ analyses: 4, withoutCost: 2, costUsd: 0.2 })],
      credits: [],
    });
    expect(totals).toMatchObject({ analyses: 4, withoutCost: 2, costBrl: 1, avgCostBrl: 0.5 });
  });

  it('sem nenhuma com custo, a média é nula', () => {
    const { totals } = buildAnalysisUsage({
      rates,
      analyses: [day({ analyses: 2, withoutCost: 2, costUsd: 0 })],
      credits: [],
    });
    expect(totals.avgCostBrl).toBeNull();
  });

  it('débito sem análise no dia e análise sem débito: cada lado entra no seu dia', () => {
    const { days, totals } = buildAnalysisUsage({
      rates,
      analyses: [day({ date: '2026-12-03' })],
      credits: [{ date: '2026-12-02', credits: 5 }],
    });
    expect(days.map((d) => [d.date, d.analyses, d.credits])).toEqual([
      ['2026-12-02', 0, 5],
      ['2026-12-03', 3, 0],
    ]);
    expect(totals).toMatchObject({ analyses: 3, credits: 5 });
  });

  it('sem nada, tudo zerado', () => {
    const result = buildAnalysisUsage({ rates, analyses: [], credits: [] });
    expect(result.days).toEqual([]);
    expect(result.totals).toMatchObject({ analyses: 0, credits: 0, costBrl: 0, avgCostBrl: null });
  });
});
