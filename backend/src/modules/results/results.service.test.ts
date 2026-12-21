import { describe, expect, it } from 'vitest';
import { heatmapFrom, resultsTimezone } from './results.service';

describe('resultsTimezone', () => {
  it.each([
    [null, 'America/Sao_Paulo'],
    [undefined, 'America/Sao_Paulo'],
    ['', 'America/Sao_Paulo'],
    ['Lua/Base', 'America/Sao_Paulo'],
    ['Asia/Tokyo', 'Asia/Tokyo'],
    ['America/Manaus', 'America/Manaus'],
  ])('fuso %s vira %s', (raw, expected) => {
    expect(resultsTimezone(raw)).toBe(expected);
  });
});

describe('heatmapFrom', () => {
  it('sem células devolve 7 × 24 zeros', () => {
    const heatmap = heatmapFrom([]);
    expect(heatmap).toHaveLength(7);
    for (const row of heatmap) expect(row).toEqual(Array.from({ length: 24 }, () => 0));
  });

  it('posiciona cada contagem no dia (0 = domingo) e na hora', () => {
    const heatmap = heatmapFrom([
      { dow: 0, hour: 23, count: 4 },
      { dow: 6, hour: 0, count: 2 },
    ]);
    expect(heatmap[0]![23]).toBe(4);
    expect(heatmap[6]![0]).toBe(2);
    expect(heatmap.flat().reduce((sum, value) => sum + value, 0)).toBe(6);
  });

  it('ignora célula fora da grade em vez de quebrar a matriz', () => {
    const heatmap = heatmapFrom([
      { dow: 7, hour: 1, count: 3 },
      { dow: 1, hour: 24, count: 3 },
    ]);
    expect(heatmap).toHaveLength(7);
    expect(heatmap.flat().every((value) => value === 0)).toBe(true);
  });
});
