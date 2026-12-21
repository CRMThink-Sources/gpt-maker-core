import { describe, expect, it } from 'vitest';
import { heatLevel, percent } from './agent-results-logic';

describe('percent', () => {
  it('arredonda a participação', () => expect(percent(96, 128)).toBe(75));
  it('é 0 sem total', () => expect(percent(0, 0)).toBe(0));
  it('arredonda para o inteiro mais próximo', () => expect(percent(1, 3)).toBe(33));
});

describe('heatLevel', () => {
  it('0 quando não há movimento', () => expect(heatLevel(0, 10)).toBe(0));
  it('4 no máximo', () => expect(heatLevel(10, 10)).toBe(4));
  it('0 sem máximo', () => expect(heatLevel(3, 0)).toBe(0));
  it('níveis intermediários crescem com a contagem', () => {
    expect(heatLevel(1, 10)).toBe(1);
    expect(heatLevel(5, 10)).toBe(2);
    expect(heatLevel(8, 10)).toBe(3);
  });
});
