import type { KnowledgeSource } from './knowledge.types';

/** Constante usual do Reciprocal Rank Fusion: suaviza a vantagem dos primeiros lugares. */
const RRF_K = 60;

interface Candidate {
  trainingId: string;
  content: string;
  distance: number;
  imageUrl?: string;
}

/**
 * Funde a lista por sentido e a lista por palavras (design D3 da change busca-hibrida-conhecimento).
 * Cada lista já vem ordenada do melhor ao pior; a pontuação é a soma de `1 / (60 + posição)` nas
 * listas em que o trecho aparece, sem comparar as escalas de distância e de rank. Empate fica com
 * quem aparece antes na lista por sentido.
 */
export function fuseRankings(
  vector: readonly Candidate[],
  lexical: readonly Candidate[],
  limit: number,
): KnowledgeSource[] {
  const entries = new Map<
    string,
    { candidate: Candidate; score: number; inVector: boolean; inLexical: boolean; order: number }
  >();
  const add = (list: readonly Candidate[], kind: 'inVector' | 'inLexical') => {
    list.forEach((candidate, position) => {
      const entry = entries.get(candidate.trainingId) ?? {
        candidate,
        score: 0,
        inVector: false,
        inLexical: false,
        order: entries.size,
      };
      entry.score += 1 / (RRF_K + position + 1);
      entry[kind] = true;
      entries.set(candidate.trainingId, entry);
    });
  };
  add(vector, 'inVector');
  add(lexical, 'inLexical');

  return [...entries.values()]
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map(({ candidate, inVector, inLexical }) => ({
      trainingId: candidate.trainingId,
      distance: candidate.distance,
      content: candidate.content,
      ...(candidate.imageUrl && { imageUrl: candidate.imageUrl }),
      origin: inVector && inLexical ? 'BOTH' : inLexical ? 'LEXICAL' : 'VECTOR',
    }));
}
