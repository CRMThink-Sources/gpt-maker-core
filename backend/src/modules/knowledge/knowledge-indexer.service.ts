import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { Counter } from 'prom-client';
import { DB, type Database } from '../../shared/database/database.module';
import { agent, aiModel, training } from '../../shared/database/schema/index';
import { metricsRegistry } from '../../shared/metrics/metrics';
import { OpenRouterEmbeddingsClient, OpenRouterEmbeddingsError } from '../models';
import { KnowledgeRepository } from './knowledge.repository';

export type IndexOutcome = 'indexed' | 'skipped' | 'stale' | 'retry' | 'failed';

export const knowledgeIndexTotal = new Counter({
  name: 'knowledge_index_total',
  help: 'Indexações de treinamento da base de conhecimento do motor interno, por resultado',
  labelNames: ['outcome'],
  registers: [metricsRegistry],
});

/** Texto que o cliente vê no treinamento falho: nunca o conteúdo nem o erro bruto do provedor. */
export const INDEX_FAILED_MESSAGE =
  'Não foi possível indexar este texto para consulta. Edite o texto para tentar de novo.';

/**
 * Gera o vetor de um treinamento de texto e grava o trecho (spec agent-knowledge-base, design D3).
 * Idempotente: relê o texto atual a cada chamada e descarta o resultado se ele mudou no meio.
 */
@Injectable()
export class KnowledgeIndexer {
  private readonly logger = new Logger(KnowledgeIndexer.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly repository: KnowledgeRepository,
    private readonly embeddings: OpenRouterEmbeddingsClient,
  ) {}

  async index(tenantId: string, trainingId: string): Promise<IndexOutcome> {
    const outcome = await this.run(tenantId, trainingId);
    knowledgeIndexTotal.inc({ outcome });
    return outcome;
  }

  private async run(tenantId: string, trainingId: string): Promise<IndexOutcome> {
    const [row] = await this.db
      .select({
        agentId: training.agentId,
        type: training.type,
        content: training.content,
        tags: training.tags,
        expiresAt: training.expiresAt,
        imageId: training.imageId,
        status: training.status,
        deletedAt: training.deletedAt,
        updatedAt: training.updatedAt,
        provider: aiModel.provider,
        agentStatus: agent.status,
      })
      .from(training)
      .innerJoin(agent, eq(agent.id, training.agentId))
      .innerJoin(aiModel, eq(aiModel.id, agent.modelId))
      .where(and(eq(training.id, trainingId), eq(training.tenantId, tenantId)));

    // Só texto de agente de motor interno; apagado, expirado ou de agente removido não se indexa.
    if (
      !row ||
      row.type !== 'TEXT' ||
      row.provider !== 'openrouter' ||
      row.deletedAt !== null ||
      row.agentStatus === 'DELETED' ||
      row.status === 'EXPIRED' ||
      !row.content?.trim()
    ) {
      return 'skipped';
    }

    try {
      const { vectors } = await this.embeddings.embed([row.content]);
      const saved = await this.repository.save({
        tenantId,
        agentId: row.agentId,
        trainingId,
        content: row.content,
        embedding: vectors[0]!,
        embeddingModel: this.embeddings.model,
        tags: row.tags,
        expiresAt: row.expiresAt,
        imageId: row.imageId,
        sourceUpdatedAt: row.updatedAt,
      });
      return saved ? 'indexed' : 'stale';
    } catch (error) {
      if (error instanceof OpenRouterEmbeddingsError && error.isTransient) {
        // Continua em processamento: a varredura tenta de novo (e desiste depois de um dia).
        this.logger.warn(
          { trainingId, kind: error.kind },
          'indexação adiada por falha transitória',
        );
        return 'retry';
      }
      // Só a categoria do erro vai para o log; nunca o texto do treinamento.
      this.logger.error(
        { trainingId, kind: error instanceof OpenRouterEmbeddingsError ? error.kind : 'UNKNOWN' },
        'indexação do treinamento falhou',
      );
      await this.repository.markFailed(tenantId, trainingId, row.updatedAt, INDEX_FAILED_MESSAGE);
      return 'failed';
    }
  }
}
