import type {
  AdminAgentAnalysisDay,
  AdminAgentAnalysisTotals,
  AdminAgentAnalysisUsage,
  AdminAgentUsage,
  AdminAgentUsageDay,
  AdminAgentUsageTotals,
} from '@gptmaker/contracts';

/** Uso medido de um dia e origem (`channel`/`test`), já somado no banco. */
export interface UsageDayRow {
  date: string;
  source: string;
  responses: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
}

/** Créditos debitados num dia (positivo) por respostas de conversa real. */
export interface CreditDayRow {
  date: string;
  credits: number;
}

export interface UsageRates {
  usdBrl: number;
  creditValueBrl: number;
}

const round = (value: number, digits: number) => {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};

const empty = (): AdminAgentUsageTotals => ({
  responses: 0,
  promptTokens: 0,
  completionTokens: 0,
  costUsd: 0,
  costBrl: 0,
  credits: 0,
  creditsValueBrl: 0,
  marginBrl: 0,
});

/** Preenche custo em reais, valor dos créditos e margem a partir das somas cruas. */
function finish(raw: AdminAgentUsageTotals, rates: UsageRates): AdminAgentUsageTotals {
  const costBrl = raw.costUsd * rates.usdBrl;
  const creditsValueBrl = raw.credits * rates.creditValueBrl;
  return {
    ...raw,
    costUsd: round(raw.costUsd, 6),
    costBrl: round(costBrl, 4),
    creditsValueBrl: round(creditsValueBrl, 4),
    marginBrl: round(creditsValueBrl - costBrl, 4),
  };
}

/**
 * Monta o uso do agente (spec agent-admin-view, "Uso, custo e margem"): a margem considera só
 * conversa real (`channel`); o teste do agente aparece à parte, pois gasta de verdade mas não rende.
 * Só entram dias com movimento, em ordem. As taxas são as vigentes (estimativa).
 */
export function buildAgentUsage(input: {
  from: string;
  to: string;
  usage: UsageDayRow[];
  credits: CreditDayRow[];
  rates: UsageRates;
}): Pick<AdminAgentUsage, 'days' | 'totals' | 'test'> {
  const byDay = new Map<string, AdminAgentUsageTotals>();
  const test = empty();
  const day = (date: string) => {
    let current = byDay.get(date);
    if (!current) byDay.set(date, (current = empty()));
    return current;
  };
  for (const row of input.usage) {
    const target = row.source === 'test' ? test : day(row.date);
    // O resumo de transferência custa, mas não é resposta ao cliente.
    if (row.source !== 'handoff_note') target.responses += row.responses;
    target.promptTokens += row.promptTokens;
    target.completionTokens += row.completionTokens;
    target.costUsd += row.costUsd;
  }
  for (const row of input.credits) day(row.date).credits += row.credits;

  const days: AdminAgentUsageDay[] = [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, raw]) => ({ date, ...finish(raw, input.rates) }));

  const sum = empty();
  for (const d of byDay.values()) {
    sum.responses += d.responses;
    sum.promptTokens += d.promptTokens;
    sum.completionTokens += d.completionTokens;
    sum.costUsd += d.costUsd;
    sum.credits += d.credits;
  }
  const { responses, promptTokens, completionTokens, costUsd, costBrl } = finish(test, input.rates);
  return {
    days,
    totals: finish(sum, input.rates),
    test: { responses, promptTokens, completionTokens, costUsd, costBrl },
  };
}

/** Análises de um dia, já somadas no banco (`costUsd` só das que tiveram custo informado). */
export interface AnalysisDayRow {
  date: string;
  analyses: number;
  partial: number;
  truncated: number;
  withoutCost: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
}

const emptyAnalysis = (): AdminAgentAnalysisTotals => ({
  analyses: 0,
  partial: 0,
  truncated: 0,
  withoutCost: 0,
  promptTokens: 0,
  completionTokens: 0,
  costUsd: 0,
  costBrl: 0,
  credits: 0,
  creditsValueBrl: 0,
  marginBrl: 0,
  avgCostBrl: null,
});

function finishAnalysis(
  raw: AdminAgentAnalysisTotals,
  rates: UsageRates,
): AdminAgentAnalysisTotals {
  const costBrl = raw.costUsd * rates.usdBrl;
  const creditsValueBrl = raw.credits * rates.creditValueBrl;
  const withCost = raw.analyses - raw.withoutCost;
  return {
    ...raw,
    costUsd: round(raw.costUsd, 6),
    costBrl: round(costBrl, 4),
    creditsValueBrl: round(creditsValueBrl, 4),
    marginBrl: round(creditsValueBrl - costBrl, 4),
    avgCostBrl: withCost > 0 ? round(costBrl / withCost, 4) : null,
  };
}

/**
 * Custo e margem das análises de resposta por dia e no período (spec agent-admin-view, "Custo e
 * margem das análises de resposta"). Custo só das análises com custo informado; créditos vêm do
 * razão. Independe do uso das respostas: nada aqui entra em `totals` delas.
 */
export function buildAnalysisUsage(input: {
  analyses: AnalysisDayRow[];
  credits: CreditDayRow[];
  rates: UsageRates;
}): AdminAgentAnalysisUsage {
  const byDay = new Map<string, AdminAgentAnalysisTotals>();
  const day = (date: string) => {
    let current = byDay.get(date);
    if (!current) byDay.set(date, (current = emptyAnalysis()));
    return current;
  };
  for (const row of input.analyses) {
    const target = day(row.date);
    target.analyses += row.analyses;
    target.partial += row.partial;
    target.truncated += row.truncated;
    target.withoutCost += row.withoutCost;
    target.promptTokens += row.promptTokens;
    target.completionTokens += row.completionTokens;
    target.costUsd += row.costUsd;
  }
  for (const row of input.credits) day(row.date).credits += row.credits;

  const days: AdminAgentAnalysisDay[] = [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, raw]) => ({ date, ...finishAnalysis(raw, input.rates) }));
  const sum = emptyAnalysis();
  for (const d of byDay.values()) {
    sum.analyses += d.analyses;
    sum.partial += d.partial;
    sum.truncated += d.truncated;
    sum.withoutCost += d.withoutCost;
    sum.promptTokens += d.promptTokens;
    sum.completionTokens += d.completionTokens;
    sum.costUsd += d.costUsd;
    sum.credits += d.credits;
  }
  return { days, totals: finishAnalysis(sum, input.rates) };
}
