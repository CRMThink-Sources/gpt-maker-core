import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import type { OpenRouterEmbeddingsClient } from '../models';
import type { KnowledgeIndexQueue } from './knowledge-index.queue';
import type { KnowledgeRepository } from './knowledge.repository';
import { KnowledgeService } from './knowledge.service';

type Chunk = { trainingId: string; content: string; distance: number; imageToken?: string };
const lexical = (trainingId: string, distance: number): Chunk & { rank: number } => ({
  trainingId,
  content: `texto ${trainingId}`,
  distance,
  rank: 0.3,
});
const vector = (trainingId: string, distance: number): Chunk => ({
  trainingId,
  content: `texto ${trainingId}`,
  distance,
});

function build(options: {
  vector?: Chunk[] | Error;
  lexical?: Array<Chunk & { rank: number }> | Error;
  hybrid?: boolean;
}) {
  const settle = <T>(value: T | Error) =>
    value instanceof Error ? vi.fn().mockRejectedValue(value) : vi.fn().mockResolvedValue(value);
  const repository = {
    search: settle(options.vector ?? []),
    searchLexical: settle(options.lexical ?? []),
  };
  const embeddings = {
    embed: vi.fn().mockResolvedValue({
      vectors: [[0.1, 0.2]],
      usage: { promptTokens: 5, reportedCostUsd: null },
    }),
  } as unknown as OpenRouterEmbeddingsClient;
  const env = {
    API_PUBLIC_URL: 'https://api.exemplo/',
    KNOWLEDGE_TOP_K: 4,
    KNOWLEDGE_MAX_DISTANCE: 0.5,
    KNOWLEDGE_HYBRID_ENABLED: options.hybrid ?? true,
    KNOWLEDGE_LEXICAL_MIN_RANK: 0.05,
    EMBEDDING_PRICE_USD_PER_TOKEN: 0.000001,
  } as Env;
  const service = new KnowledgeService(
    repository as unknown as KnowledgeRepository,
    embeddings,
    {} as KnowledgeIndexQueue,
    env,
  );
  return { service, repository };
}

const ask = (service: KnowledgeService) =>
  service.search({ tenantId: 't', agentId: 'a', text: 'plano 11' });

describe('busca de conhecimento híbrida', () => {
  it('trecho achado só por palavras entra mesmo acima do limite de distância', async () => {
    const { service } = build({ vector: [vector('x', 0.8)], lexical: [lexical('x', 0.8)] });

    const result = await ask(service);

    expect(result.snippets).toEqual(['texto x']);
    expect(result.sources).toEqual([
      { trainingId: 'x', distance: 0.8, content: 'texto x', origin: 'LEXICAL' },
    ]);
    expect(result.lookup).toEqual({ limit: 0.5, nearest: 0.8, empty: null });
  });

  it('trecho só por sentido acima do limite continua de fora', async () => {
    const { service } = build({ vector: [vector('x', 0.8)], lexical: [] });

    const result = await ask(service);

    expect(result.snippets).toEqual([]);
    expect(result.lookup?.empty).toBe('ABOVE_LIMIT');
  });

  it('trecho achado pelas duas buscas vem uma vez, com origem BOTH', async () => {
    const { service } = build({ vector: [vector('x', 0.2)], lexical: [lexical('x', 0.2)] });

    const result = await ask(service);

    expect(result.sources?.map((s) => [s.trainingId, s.origin])).toEqual([['x', 'BOTH']]);
  });

  it('trecho com imagem leva o endereço público dela', async () => {
    const { service } = build({
      vector: [{ ...vector('x', 0.2), imageToken: 'abc' }, vector('y', 0.3)],
    });

    const result = await ask(service);

    expect(result.sources?.map((s) => s.imageUrl)).toEqual([
      'https://api.exemplo/public/training-images/abc',
      undefined,
    ]);
  });

  it('falha na busca por palavras não derruba a por sentido', async () => {
    const { service } = build({ vector: [vector('x', 0.2)], lexical: new Error('banco') });

    const result = await ask(service);

    expect(result.snippets).toEqual(['texto x']);
    expect(result.lookup?.empty).toBeNull();
  });

  it('falha na busca por sentido segue com as palavras', async () => {
    const { service } = build({ vector: new Error('banco'), lexical: [lexical('x', 0.7)] });

    const result = await ask(service);

    expect(result.snippets).toEqual(['texto x']);
  });

  it('falha na busca por sentido com as palavras sem achado é FAILED, não NONE_INDEXED', async () => {
    const { service } = build({ vector: new Error('banco'), lexical: [] });

    const result = await ask(service);

    expect(result.snippets).toEqual([]);
    expect(result.lookup?.empty).toBe('FAILED');
  });

  it('falha nas duas vira resposta sem trechos, mantendo o custo do embedding', async () => {
    const { service } = build({ vector: new Error('a'), lexical: new Error('b') });

    const result = await ask(service);

    expect(result.snippets).toEqual([]);
    expect(result.usage).toEqual({ tokens: 5, costUsd: 5 * 0.000001 });
    expect(result.lookup?.empty).toBe('FAILED');
  });

  it('desligada, não consulta as palavras e pede só TOP_K ao banco', async () => {
    const { service, repository } = build({
      hybrid: false,
      vector: [vector('x', 0.2)],
      lexical: [lexical('y', 0.9)],
    });

    const result = await ask(service);

    expect(repository.searchLexical).not.toHaveBeenCalled();
    expect(repository.search).toHaveBeenCalledWith(expect.objectContaining({ limit: 4 }));
    expect(result.sources?.map((s) => s.trainingId)).toEqual(['x']);
  });

  it('ligada, busca mais candidatos do que entrega e entrega no máximo TOP_K', async () => {
    const many = Array.from({ length: 6 }, (_, i) => vector(`v${i}`, 0.1 + i / 100));
    const { service, repository } = build({ vector: many, lexical: [lexical('l', 0.9)] });

    const result = await ask(service);

    expect(repository.search).toHaveBeenCalledWith(expect.objectContaining({ limit: 12 }));
    expect(result.snippets).toHaveLength(4);
  });
});
