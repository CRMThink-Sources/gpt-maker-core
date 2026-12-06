import type {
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
    target.responses += row.responses;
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
