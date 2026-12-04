import type { CreditSuggestion, PricingSettingsInput } from '@gptmaker/contracts';

/** Preço do modelo em USD por token (foto do cadastro ou valor atual do catálogo). */
export interface TokenPrices {
  pricePromptUsd: number;
  priceCompletionUsd: number;
}

export type PricingSettingsValues = Required<PricingSettingsInput>;

/**
 * Sugestão de créditos por resposta (spec openrouter-models, design D5):
 * `max(1, ⌈(tokensIn × preçoIn + tokensOut × preçoOut) × câmbio × (1 + margem) ÷ valorDoCrédito⌉)`.
 * Só sugere: o valor gravado no modelo é sempre o que o operador confirma. Devolve também os
 * termos da conta, para a tela mostrar tudo aberto.
 */
export function suggestCredits(
  prices: TokenPrices,
  settings: PricingSettingsValues,
): CreditSuggestion {
  const costUsd =
    settings.avgInputTokens * prices.pricePromptUsd +
    settings.avgOutputTokens * prices.priceCompletionUsd;
  const costBrl = costUsd * settings.usdBrl;
  const raw = (costBrl * (1 + settings.marginPct / 100)) / settings.creditValueBrl;
  // O arredondamento a 9 casas evita que ruído de ponto flutuante (2,0000000000000004) some um crédito.
  const credits = Math.max(1, Math.ceil(Number(raw.toFixed(9))));
  return {
    credits,
    costUsd,
    costBrl,
    terms: {
      tokensIn: settings.avgInputTokens,
      tokensOut: settings.avgOutputTokens,
      pricePromptUsd: prices.pricePromptUsd,
      priceCompletionUsd: prices.priceCompletionUsd,
      usdBrl: settings.usdBrl,
      marginPct: settings.marginPct,
      creditValueBrl: settings.creditValueBrl,
    },
  };
}
