import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { OpenRouterEmbeddingsClient, OpenRouterEmbeddingsError } from '../models';
import { KnowledgeRepository } from './knowledge.repository';
import { KnowledgeIndexQueue } from './knowledge-index.queue';
import { Counter } from 'prom-client';
import { metricsRegistry } from '../../shared/metrics/metrics';
import type { KnowledgeProvider, KnowledgeQuery, KnowledgeResult } from './knowledge.types';

export const knowledgeSearchFailuresTotal = new Counter({
  name: 'knowledge_search_failures_total',
  help: 'Buscas na base de conhecimento do motor interno que falharam (a resposta segue sem trechos)',
  registers: [metricsRegistry],
});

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
      // Sem filtro de distância no banco: o mais próximo, mesmo acima do limite, explica o vazio.
      const nearestChunks = await this.repository.search({
        tenantId: query.tenantId,
        agentId: query.agentId,
        embedding: embedded.vectors[0]!,
        limit: this.env.KNOWLEDGE_TOP_K,
      });
      const found = nearestChunks.filter((chunk) => chunk.distance <= limit);
      const nearest = nearestChunks[0]?.distance ?? null;
      return {
        snippets: found.map((chunk) => chunk.content),
        sources: found.map(({ trainingId, distance, content }) => ({
          trainingId,
          distance,
          content,
        })),
        usage,
        lookup: {
          limit,
          nearest,
          empty: found.length ? null : nearestChunks.length ? 'ABOVE_LIMIT' : 'NONE_INDEXED',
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
