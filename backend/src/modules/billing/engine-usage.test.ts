import { describe, expect, it } from 'vitest';
import { estimateCostUsd, marginOf } from './engine-usage';

describe('estimateCostUsd', () => {
  it('tokens × preço gravado, prompt e completion separados', () => {
    const cost = estimateCostUsd(
      { promptTokens: 1000, completionTokens: 200 },
      { pricePromptUsd: 0.0000004, priceCompletionUsd: 0.0000016 },
    );
    expect(cost).toBeCloseTo(0.0004 + 0.00032, 10);
  });

  it('preço zero ou ausente: custo zero', () => {
    expect(
      estimateCostUsd(
        { promptTokens: 5000, completionTokens: 5000 },
        { pricePromptUsd: 0, priceCompletionUsd: 0 },
      ),
    ).toBe(0);
    expect(
      estimateCostUsd(
        { promptTokens: 5000, completionTokens: 5000 },
        { pricePromptUsd: null, priceCompletionUsd: null },
      ),
    ).toBe(0);
  });
});

describe('marginOf', () => {
  const base = { usdBrl: 5, creditsDebited: 2, creditValueBrl: 0.1 };

  it('margem positiva: receita acima do custo', () => {
    const result = marginOf({ ...base, estimatedCostUsd: 0.01 }); // custo R$ 0,05 < receita R$ 0,20
    expect(result.loss).toBe(false);
    expect(result.marginBrl).toBeCloseTo(0.15, 10);
  });

  it('margem negativa: custo acima da receita', () => {
    const result = marginOf({ ...base, estimatedCostUsd: 0.05 }); // custo R$ 0,25 > receita R$ 0,20
    expect(result.loss).toBe(true);
    expect(result.marginBrl).toBeCloseTo(-0.05, 10);
  });

  it('custo igual à receita não é prejuízo', () => {
    expect(marginOf({ ...base, estimatedCostUsd: 0.04 }).loss).toBe(false);
  });

  it('custo zero nunca é prejuízo', () => {
    expect(marginOf({ ...base, estimatedCostUsd: 0 }).loss).toBe(false);
  });
});
