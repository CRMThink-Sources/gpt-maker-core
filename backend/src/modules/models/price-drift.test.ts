import { describe, expect, it } from 'vitest';
import type { PricingSettingsValues } from './credit-suggestion';
import type { NormalizedOpenRouterModel } from './openrouter/openrouter.normalize';
import { detectPriceDrift } from './price-drift';

const settings: PricingSettingsValues = {
  creditValueBrl: 0.0788,
  usdBrl: 5.5,
  marginPct: 100,
  avgInputTokens: 3000,
  avgOutputTokens: 500,
};

const perMillion = (usd: number) => usd / 1_000_000;

const current = (over: Partial<NormalizedOpenRouterModel> = {}): NormalizedOpenRouterModel => ({
  id: 'openai/gpt-4.1-mini',
  name: 'GPT-4.1 Mini',
  contextLength: 1000,
  pricePromptUsd: perMillion(0.4),
  priceCompletionUsd: perMillion(1.6),
  available: true,
  capabilities: null,
  ...over,
});

// Como o banco devolve: texto com 12 casas.
const recorded = { pricePromptUsd: '0.000000400000', priceCompletionUsd: '0.000001600000' };

describe('detectPriceDrift', () => {
  it('não avisa quando o preço atual é igual ao gravado, mesmo com ruído de ponto flutuante', () => {
    expect(detectPriceDrift(recorded, current(), settings)).toBeNull();
    expect(
      detectPriceDrift(recorded, current({ pricePromptUsd: 0.4 / 1_000_000 + 1e-16 }), settings),
    ).toBeNull();
  });

  it('avisa quando o OpenRouter passou a cobrar mais, com o preço atual e a sugestão recalculada', () => {
    const drift = detectPriceDrift(
      recorded,
      current({ pricePromptUsd: perMillion(15), priceCompletionUsd: perMillion(75) }),
      settings,
    );
    expect(drift).toEqual({
      currentPromptUsd: perMillion(15),
      currentCompletionUsd: perMillion(75),
      suggestedCredits: 12,
    });
  });

  it('avisa também quando o preço caiu', () => {
    const drift = detectPriceDrift(
      recorded,
      current({ pricePromptUsd: perMillion(0.1), priceCompletionUsd: perMillion(0.2) }),
      settings,
    );
    expect(drift).not.toBeNull();
    expect(drift?.suggestedCredits).toBe(1);
  });

  it('avisa se só um dos dois preços mudou', () => {
    expect(
      detectPriceDrift(recorded, current({ priceCompletionUsd: perMillion(2) }), settings),
    ).not.toBeNull();
  });

  it.each([
    ['o modelo sumiu do catálogo', undefined],
    ['o preço atual é inválido', current({ available: false, pricePromptUsd: null })],
  ])('não avisa quando %s', (_nome, atual) => {
    expect(detectPriceDrift(recorded, atual, settings)).toBeNull();
  });
});
