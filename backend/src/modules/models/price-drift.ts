import type { ModelPriceDrift } from '@gptmaker/contracts';
import { type PricingSettingsValues, suggestCredits } from './credit-suggestion';
import type { NormalizedOpenRouterModel } from './openrouter/openrouter.normalize';

/** Preço gravado no cadastro (colunas `numeric`, em USD por token). */
export interface RecordedPrice {
  pricePromptUsd: string | number;
  priceCompletionUsd: string | number;
}

/** O banco guarda 12 casas; compara nesse mesmo grão para não acusar ruído de ponto flutuante. */
const grain = (value: string | number) => Number(Number(value).toFixed(12));

/**
 * Aviso de divergência (spec openrouter-models, design D8): só existe quando o preço atual do
 * catálogo é válido e difere do gravado. Modelo sumido do catálogo ou com preço inválido não gera
 * aviso. Nunca altera o que está gravado: só informa e recalcula a sugestão.
 */
export function detectPriceDrift(
  recorded: RecordedPrice,
  current: NormalizedOpenRouterModel | undefined,
  settings: PricingSettingsValues,
): ModelPriceDrift | null {
  if (!current?.available) return null;
  const currentPrompt = current.pricePromptUsd!;
  const currentCompletion = current.priceCompletionUsd!;
  const same =
    grain(recorded.pricePromptUsd) === grain(currentPrompt) &&
    grain(recorded.priceCompletionUsd) === grain(currentCompletion);
  if (same) return null;
  return {
    currentPromptUsd: currentPrompt,
    currentCompletionUsd: currentCompletion,
    suggestedCredits: suggestCredits(
      { pricePromptUsd: currentPrompt, priceCompletionUsd: currentCompletion },
      settings,
    ).credits,
  };
}
