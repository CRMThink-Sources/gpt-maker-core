import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import type { OpenRouterEmbeddingsClient } from '../models';
import type { KnowledgeIndexQueue } from './knowledge-index.queue';
import type { KnowledgeRepository } from './knowledge.repository';
import { KnowledgeService } from './knowledge.service';

const env = {
  KNOWLEDGE_TOP_K: 4,
  KNOWLEDGE_MAX_DISTANCE: 0.5,
  EMBEDDING_PRICE_USD_PER_TOKEN: 0.000001,
} as Env;

function build(options: {
  chunks?: Array<{ trainingId: string; content: string; distance: number }>;
  searchFails?: boolean;
}) {
  const repository = {
    search: options.searchFails
      ? vi.fn().mockRejectedValue(new Error('banco fora'))
      : vi.fn().mockResolvedValue(options.chunks ?? []),
  } as unknown as KnowledgeRepository;
  const embeddings = {
    embed: vi.fn().mockResolvedValue({
      vectors: [[0.1, 0.2]],
      usage: { promptTokens: 12, reportedCostUsd: null },
    }),
  } as unknown as OpenRouterEmbeddingsClient;
  return new KnowledgeService(repository, embeddings, {} as KnowledgeIndexQueue, env);
}

describe('busca de conhecimento do motor interno', () => {
  it('informa o treinamento e a distância de cada trecho, na mesma ordem dos trechos', async () => {
    const service = build({
      chunks: [
        { trainingId: 't-1', content: 'Horário: 9h às 18h', distance: 0.12 },
        { trainingId: 't-2', content: 'Entrega em 3 dias', distance: 0.31 },
      ],
    });

    const result = await service.search({ tenantId: 'x', agentId: 'y', text: 'qual o horário?' });

    expect(result.snippets).toEqual(['Horário: 9h às 18h', 'Entrega em 3 dias']);
    expect(result.sources).toEqual([
      { trainingId: 't-1', distance: 0.12, content: 'Horário: 9h às 18h', origin: 'VECTOR' },
      { trainingId: 't-2', distance: 0.31, content: 'Entrega em 3 dias', origin: 'VECTOR' },
    ]);
    expect(result.sources!.map((s) => s.content)).toEqual(result.snippets);
    expect(result.lookup).toEqual({ limit: 0.5, nearest: 0.12, empty: null });
  });

  it('o limite de distância é aplicado pelo serviço, sem pedir o filtro ao banco', async () => {
    const service = build({
      chunks: [
        { trainingId: 't-1', content: 'perto', distance: 0.4 },
        { trainingId: 't-2', content: 'longe', distance: 0.7 },
      ],
    });

    const result = await service.search({ tenantId: 'x', agentId: 'y', text: 'pergunta' });

    expect(result.snippets).toEqual(['perto']);
    expect(result.sources!.map((s) => s.trainingId)).toEqual(['t-1']);
    expect(result.lookup).toEqual({ limit: 0.5, nearest: 0.4, empty: null });
  });

  it('nada dentro do limite: motivo ABOVE_LIMIT com a menor distância encontrada', async () => {
    const service = build({ chunks: [{ trainingId: 't-1', content: 'x', distance: 0.68 }] });

    const result = await service.search({ tenantId: 'x', agentId: 'y', text: 'pergunta' });

    expect(result.snippets).toEqual([]);
    expect(result.lookup).toEqual({ limit: 0.5, nearest: 0.68, empty: 'ABOVE_LIMIT' });
  });

  it('agente sem trecho indexado e válido: motivo NONE_INDEXED', async () => {
    const result = await build({ chunks: [] }).search({
      tenantId: 'x',
      agentId: 'y',
      text: 'pergunta',
    });

    expect(result.lookup).toEqual({ limit: 0.5, nearest: null, empty: 'NONE_INDEXED' });
  });

  it('mantém o custo do embedding medido junto dos trechos', async () => {
    const result = await build({ chunks: [] }).search({ tenantId: 'x', agentId: 'y', text: 'oi' });

    expect(result.usage).toEqual({ tokens: 12, costUsd: 12 * 0.000001 });
    expect(result.sources).toEqual([]);
  });

  it('falha na busca devolve resposta sem trechos nem origem e mantém o custo já pago', async () => {
    const result = await build({ searchFails: true }).search({
      tenantId: 'x',
      agentId: 'y',
      text: 'qual o horário?',
    });

    expect(result.snippets).toEqual([]);
    expect(result.sources).toBeUndefined();
    expect(result.usage).toEqual({ tokens: 12, costUsd: 12 * 0.000001 });
    expect(result.lookup).toEqual({ limit: 0.5, nearest: null, empty: 'FAILED' });
  });

  it('pergunta vazia não busca nem gera origem', async () => {
    const result = await build({}).search({ tenantId: 'x', agentId: 'y', text: '   ' });

    expect(result).toEqual({
      snippets: [],
      lookup: { limit: 0.5, nearest: null, empty: 'NO_TEXT' },
    });
  });
});
