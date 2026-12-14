import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { OpenRouterEmbeddingsClient, OpenRouterEmbeddingsError } from '../models';
import { type FoundChunk, KnowledgeRepository } from './knowledge.repository';
import { trainingImageUrl } from '../../shared/http/training-image-url';
import { KnowledgeIndexQueue } from './knowledge-index.queue';
import { fuseRankings } from './rank-fusion';
import { Counter, Histogram } from 'prom-client';
import { metricsRegistry } from '../../shared/metrics/metrics';
import type { KnowledgeProvider, KnowledgeQuery, KnowledgeResult } from './knowledge.types';

export const knowledgeSearchFailuresTotal = new Counter({
  name: 'knowledge_search_failures_total',
  help: 'Buscas na base de conhecimento do motor interno que falharam (a resposta segue sem trechos)',
  registers: [metricsRegistry],
});

export const knowledgeSearchDuration = new Histogram({
  name: 'knowledge_search_duration_seconds',
  help: 'Duração da consulta ao banco na busca de conhecimento, por tipo de busca',
  labelNames: ['kind'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
  registers: [metricsRegistry],
});

async function timed<T>(kind: 'vector' | 'lexical', run: () => Promise<T>): Promise<T> {
  const stop = knowledgeSearchDuration.startTimer({ kind });
  try {
    return await run();
  } finally {
    stop();
  }
}

/**
 * Busca de conhecimento do motor interno e operações que o treinamento pede (spec
 * agent-knowledge-base). A busca nunca derruba a resposta: falha vira resposta sem trechos.
 */
@Injectable()
export class KnowledgeService implements KnowledgeProvider {
  private readonly logger = new Logger(KnowledgeService.name);

  constructor(
    private readonly repository: KnowledgeRepository,
    private readonly embeddings: OpenRouterEmbeddingsClient,
    private readonly queue: KnowledgeIndexQueue,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async search(query: KnowledgeQuery): Promise<KnowledgeResult> {
    const limit = this.env.KNOWLEDGE_MAX_DISTANCE;
    const text = query.text.trim();
    if (!text) return { snippets: [], lookup: { limit, nearest: null, empty: 'NO_TEXT' } };
    // O custo do embedding já foi pago mesmo que a busca no banco falhe: não se perde.
    let usage: KnowledgeResult['usage'];
    try {
      const embedded = await this.embeddings.embed([text]);
      usage = {
        tokens: embedded.usage.promptTokens,
        costUsd:
          embedded.usage.reportedCostUsd ??
          embedded.usage.promptTokens * this.env.EMBEDDING_PRICE_USD_PER_TOKEN,
      };
      const embedding = embedded.vectors[0]!;
      const hybrid = this.env.KNOWLEDGE_HYBRID_ENABLED === true;
      const topK = this.env.KNOWLEDGE_TOP_K;
      // Na fusão, cada busca traz mais candidatos que o entregue (design D3).
      const candidates = hybrid ? Math.max(topK * 3, 10) : topK;
      // Sem filtro de distância no banco: o mais próximo, mesmo acima do limite, explica o vazio.
      const [vectorRun, lexicalRun] = await Promise.allSettled([
        timed('vector', () =>
          this.repository.search({
            tenantId: query.tenantId,
            agentId: query.agentId,
            embedding,
            limit: candidates,
          }),
        ),
        hybrid
          ? timed('lexical', () =>
              this.repository.searchLexical({
                tenantId: query.tenantId,
                agentId: query.agentId,
                text,
                embedding,
                limit: candidates,
                minRank: this.env.KNOWLEDGE_LEXICAL_MIN_RANK,
              }),
            )
          : Promise.resolve([]),
      ]);
      // As duas falharam: cai no tratamento de falha. Uma só falhando segue com a outra (design D5).
      if (lexicalRun.status === 'rejected') this.logSearchFailure('lexical', lexicalRun.reason);
      if (vectorRun.status === 'rejected') {
        if (!hybrid || lexicalRun.status === 'rejected') throw vectorRun.reason;
        this.logSearchFailure('vector', vectorRun.reason);
      }
      const nearestChunks = vectorRun.status === 'fulfilled' ? vectorRun.value : [];
      const lexicalChunks = lexicalRun.status === 'fulfilled' ? lexicalRun.value : [];

      // O corte de distância vale só para o trecho achado apenas por sentido (design D4).
      const withinLimit = nearestChunks.filter((chunk) => chunk.distance <= limit);
      const sources = fuseRankings(
        this.withImageUrls(withinLimit),
        this.withImageUrls(lexicalChunks),
        topK,
      );
      const distances = [...nearestChunks, ...lexicalChunks].map((chunk) => chunk.distance);
      const nearest = distances.length ? Math.min(...distances) : null;
      return {
        snippets: sources.map((source) => source.content),
        sources,
        usage,
        lookup: {
          limit,
          nearest,
          empty: sources.length
            ? null
            : vectorRun.status === 'rejected'
              ? 'FAILED'
              : nearestChunks.length
                ? 'ABOVE_LIMIT'
                : 'NONE_INDEXED',
        },
      };
    } catch (error) {
      knowledgeSearchFailuresTotal.inc();
      // Só a categoria: a pergunta do cliente nunca vai para o log.
      this.logger.warn(
        { kind: error instanceof OpenRouterEmbeddingsError ? error.kind : 'UNKNOWN' },
        'busca de conhecimento falhou; resposta segue sem trechos',
      );
      const lookup = { limit, nearest: null, empty: 'FAILED' as const };
      return usage ? { snippets: [], usage, lookup } : { snippets: [], lookup };
    }
  }

  private withImageUrls(chunks: FoundChunk[]) {
    return chunks.map(({ imageToken, ...chunk }) => ({
      ...chunk,
      ...(imageToken && { imageUrl: trainingImageUrl(this.env.API_PUBLIC_URL, imageToken) }),
    }));
  }

  /** Só a categoria: a pergunta do cliente nunca vai para o log. */
  private logSearchFailure(kind: 'vector' | 'lexical', error: unknown): void {
    knowledgeSearchFailuresTotal.inc();
    this.logger.warn(
      { search: kind, err: error instanceof Error ? error.name : 'UNKNOWN' },
      'uma das buscas de conhecimento falhou; segue com a outra',
    );
  }

  /** Pede a indexação (criação, edição do texto ou troca para o motor interno). */
  requestIndex(tenantId: string, trainingId: string): Promise<void> {
    return this.queue.enqueue(tenantId, trainingId);
  }

  /** O agente acabou de trocar para o motor interno: indexa os textos que ele já tinha. */
  async requestIndexForAgent(tenantId: string, agentId: string): Promise<number> {
    const ids = await this.repository.unindexedTrainingIds(tenantId, agentId);
    for (const id of ids) await this.queue.enqueue(tenantId, id);
    return ids.length;
  }

  /** Apagar ou expirar o treinamento: o agente deixa de usá-lo já na próxima resposta. */
  remove(tenantId: string, trainingId: string): Promise<void> {
    return this.repository.removeByTraining(tenantId, trainingId);
  }

  /** Tags, validade ou imagem mudaram sem mudar o texto. */
  syncMeta(
    tenantId: string,
    trainingId: string,
    meta: { tags: string[]; expiresAt: Date | null; imageId: string | null },
  ): Promise<void> {
    return this.repository.syncMeta(tenantId, trainingId, meta);
  }
}
