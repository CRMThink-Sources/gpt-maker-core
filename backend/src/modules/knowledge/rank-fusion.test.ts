import { describe, expect, it } from 'vitest';
import { fuseRankings } from './rank-fusion';

const chunk = (trainingId: string, distance = 0.3) => ({
  trainingId,
  content: `texto ${trainingId}`,
  distance,
});

describe('fusão das buscas por sentido e por palavras', () => {
  it('trecho achado pelas duas buscas vem antes e é marcado como BOTH', () => {
    const result = fuseRankings([chunk('a'), chunk('b')], [chunk('b'), chunk('c')], 4);

    expect(result.map((r) => [r.trainingId, r.origin])).toEqual([
      ['b', 'BOTH'],
      ['a', 'VECTOR'],
      ['c', 'LEXICAL'],
    ]);
  });

  it('entrega cada trecho uma única vez, com o conteúdo e a distância originais', () => {
    const result = fuseRankings([chunk('a', 0.1)], [chunk('a', 0.1)], 4);

    expect(result).toEqual([
      { trainingId: 'a', distance: 0.1, content: 'texto a', origin: 'BOTH' },
    ]);
  });

  it('respeita o limite de trechos', () => {
    const result = fuseRankings([chunk('a'), chunk('b'), chunk('c')], [chunk('d')], 2);

    expect(result).toHaveLength(2);
  });

  it('empate fica com a lista por sentido', () => {
    const result = fuseRankings([chunk('a')], [chunk('b')], 4);

    expect(result.map((r) => r.trainingId)).toEqual(['a', 'b']);
  });

  it('uma lista vazia devolve a outra na mesma ordem', () => {
    expect(fuseRankings([], [chunk('x'), chunk('y')], 4).map((r) => r.trainingId)).toEqual([
      'x',
      'y',
    ]);
    expect(fuseRankings([chunk('x'), chunk('y')], [], 4).map((r) => r.origin)).toEqual([
      'VECTOR',
      'VECTOR',
    ]);
  });
});
