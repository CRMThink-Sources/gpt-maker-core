import { describe, expect, it } from 'vitest';
import { type PricingSettingsValues, suggestCredits } from './credit-suggestion';

const settings: PricingSettingsValues = {
  creditValueBrl: 0.0788,
  usdBrl: 5.5,
  marginPct: 100,
  avgInputTokens: 3000,
  avgOutputTokens: 500,
};

const perMillion = (usd: number) => usd / 1_000_000;

describe('suggestCredits', () => {
  it('reproduz o exemplo da spec: US$ 0,40 e US$ 1,60 por milhão dão 1 crédito', () => {
    const result = suggestCredits(
      { pricePromptUsd: perMillion(0.4), priceCompletionUsd: perMillion(1.6) },
      settings,
    );
    expect(result.costUsd).toBeCloseTo(0.002, 9);
    expect(result.costBrl).toBeCloseTo(0.011, 9);
    expect(result.credits).toBe(1);
  });

  it('devolve os termos da conta para a tela mostrar aberta', () => {
    const result = suggestCredits(
      { pricePromptUsd: 0.000001, priceCompletionUsd: 0.000002 },
      settings,
    );
    expect(result.terms).toEqual({
      tokensIn: 3000,
      tokensOut: 500,
      pricePromptUsd: 0.000001,
      priceCompletionUsd: 0.000002,
      usdBrl: 5.5,
      marginPct: 100,
      creditValueBrl: 0.0788,
    });
  });

  it.each([
    ['modelo gratuito', { pricePromptUsd: 0, priceCompletionUsd: 0 }, 1],
    [
      'custo muito baixo',
      { pricePromptUsd: perMillion(0.05), priceCompletionUsd: perMillion(0.1) },
      1,
    ],
    // 3000 × 3/M + 500 × 15/M = US$ 0,0165 → R$ 0,09075 → ×2 = 0,1815 → ÷ 0,0788 = 2,30 → 3
    [
      'arredonda para cima',
      { pricePromptUsd: perMillion(3), priceCompletionUsd: perMillion(15) },
      3,
    ],
    // 3000 × 15/M + 500 × 75/M = US$ 0,0825 → R$ 0,45375 → ×2 = 0,9075 → ÷ 0,0788 = 11,52 → 12
    ['modelo caro', { pricePromptUsd: perMillion(15), priceCompletionUsd: perMillion(75) }, 12],
  ])('%s', (_nome, prices, credits) => {
    expect(suggestCredits(prices, settings).credits).toBe(credits);
  });

  it('não soma um crédito por ruído de ponto flutuante quando a conta fecha exata', () => {
    // Crédito = R$ 0,011 com margem 0 e custo de R$ 0,022 dá exatamente 2 créditos.
    const exact: PricingSettingsValues = {
      creditValueBrl: 0.011,
      usdBrl: 1,
      marginPct: 0,
      avgInputTokens: 1000,
      avgOutputTokens: 1000,
    };
    expect(
      suggestCredits({ pricePromptUsd: 0.000011, priceCompletionUsd: 0.000011 }, exact).credits,
    ).toBe(2);
  });

  it('a margem zero cobra só o custo e a margem maior sobe a sugestão', () => {
    const prices = { pricePromptUsd: perMillion(3), priceCompletionUsd: perMillion(15) };
    const semMargem = suggestCredits(prices, { ...settings, marginPct: 0 }).credits;
    const comMargem = suggestCredits(prices, { ...settings, marginPct: 300 }).credits;
    expect(semMargem).toBe(2);
    expect(comMargem).toBeGreaterThan(semMargem);
  });

  it('acompanha o câmbio e o valor do crédito', () => {
    const prices = { pricePromptUsd: perMillion(3), priceCompletionUsd: perMillion(15) };
    const base = suggestCredits(prices, settings).credits;
    expect(suggestCredits(prices, { ...settings, usdBrl: 11 }).credits).toBeGreaterThan(base);
    expect(suggestCredits(prices, { ...settings, creditValueBrl: 0.5 }).credits).toBe(1);
  });
});
