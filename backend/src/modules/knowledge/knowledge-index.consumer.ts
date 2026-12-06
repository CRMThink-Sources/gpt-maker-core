import { safeError } from './safe-error';
import { Nack, RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { and, eq, exists, gt, inArray, isNull, lt, notExists, or, sql } from 'drizzle-orm';
import type Redis from 'ioredis';
import { newTraceId, runWithContext } from '../../shared/context/request-context';
import { DB, type Database } from '../../shared/database/database.module';
import { agent, aiModel, training, trainingChunk } from '../../shared/database/schema/index';
import { QUEUES } from '../../shared/messaging/topology';
import { DistributedLock } from '../../shared/redis/distributed-lock';
import { REDIS } from '../../shared/redis/redis.module';
import type { KnowledgeIndexMessage } from './knowledge-index.queue';
import { KnowledgeIndexer } from './knowledge-indexer.service';

/** Em processamento há mais que isso sem andar: a mensagem se perdeu ou o provedor falhou. */
export const SWEEP_STALE_MS = 3 * 60_000;
/** Depois disso sem indexar, o treinamento passa a falho em vez de tentar para sempre. */
export const SWEEP_GIVE_UP_MS = 24 * 60 * 60_000;
export const SWEEP_BATCH_SIZE = 50;
export const GIVE_UP_MESSAGE =
  'Não foi possível indexar este texto para consulta. Edite o texto para tentar de novo.';

/**
 * Worker da indexação: uma mensagem por pedido e, a cada minuto, a varredura dos treinamentos de
 * agente interno que ficaram sem trecho atual (mensagem perdida, falha transitória e os textos
 * que o agente já tinha ao trocar de modelo). O estado fica no banco; a mensagem é só o aviso.
 */
@Injectable()
export class KnowledgeIndexConsumer {
  private readonly logger = new Logger(KnowledgeIndexConsumer.name);
  private readonly lock: DistributedLock;

  constructor(
    private readonly indexer: KnowledgeIndexer,
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) redis: Redis,
  ) {
    this.lock = new DistributedLock(redis);
  }

  @RabbitSubscribe({ queue: QUEUES.knowledgeIndex, createQueueIfNotExists: false })
  async onMessage(message: KnowledgeIndexMessage | undefined): Promise<Nack | void> {
    if (!message?.trainingId || !message.tenantId) return new Nack(false);
    const context = { traceId: newTraceId(), tenantId: message.tenantId };
    await runWithContext(context, async () => {
      try {
        await this.indexer.index(message.tenantId, message.trainingId);
      } catch (error) {
        // Erro inesperado (banco fora): o treinamento segue em processamento e a varredura retoma.
        this.logger.error(
          { trainingId: message.trainingId, err: safeError(error) },
          'indexação falhou',
        );
      }
    });
  }

  @Cron('* * * * *', { name: 'knowledge-index-sweep' })
  async sweep(): Promise<void> {
    await runWithContext({ traceId: newTraceId() }, async () => {
      try {
        await this.lock.runExclusive('job:knowledge-index-sweep', 55_000, () => this.runSweep());
      } catch (error) {
        this.logger.error({ err: safeError(error) }, 'varredura da indexação falhou');
      }
    });
  }

  /** Treinamentos de texto de agente interno sem trecho tão novo quanto o texto. */
  async runSweep(now = new Date()): Promise<{ indexed: number; gaveUp: number }> {
    const gaveUp = await this.giveUp(now);
    const pending = await this.db
      .select({ id: training.id, tenantId: training.tenantId })
      .from(training)
      .innerJoin(agent, eq(agent.id, training.agentId))
      .innerJoin(aiModel, eq(aiModel.id, agent.modelId))
      .where(
        and(
          eq(aiModel.provider, 'openrouter'),
          sql`${agent.status} <> 'DELETED'`,
          eq(training.type, 'TEXT'),
          // Texto vazio o indexador pula: fora do lote, senão ocupa vaga e é reprocessado sempre.
          sql`btrim(coalesce(${training.content}, '')) <> ''`,
          isNull(training.deletedAt),
          inArray(training.status, ['PROCESSING', 'DONE']),
          or(isNull(training.expiresAt), gt(training.expiresAt, now)),
          notExists(
            this.db
              .select({ one: sql`1` })
              .from(trainingChunk)
              .where(
                and(
                  eq(trainingChunk.trainingId, training.id),
                  sql`${trainingChunk.updatedAt} >= ${training.updatedAt}`,
                ),
              ),
          ),
          // Em processamento recente: a mensagem ainda deve estar a caminho. Já concluído sem
          // trecho (agente que acabou de trocar para o motor interno) não espera.
          or(
            eq(training.status, 'DONE'),
            lt(training.updatedAt, new Date(now.getTime() - SWEEP_STALE_MS)),
          ),
        ),
      )
      .limit(SWEEP_BATCH_SIZE);

    let indexed = 0;
    for (const row of pending) {
      try {
        if ((await this.indexer.index(row.tenantId, row.id)) === 'indexed') indexed += 1;
      } catch (error) {
        this.logger.error(
          { trainingId: row.id, err: safeError(error) },
          'indexação da varredura falhou',
        );
      }
    }
    if (pending.length)
      this.logger.log({ count: pending.length, indexed }, 'varredura da indexação');
    return { indexed, gaveUp };
  }

  /** Em processamento há mais de um dia (provedor fora por muito tempo): passa a falho. */
  private async giveUp(now: Date): Promise<number> {
    const rows = await this.db
      .update(training)
      .set({ status: 'FAILED', error: GIVE_UP_MESSAGE, updatedAt: sql`${training.updatedAt}` })
      .where(
        and(
          eq(training.status, 'PROCESSING'),
          eq(training.type, 'TEXT'),
          isNull(training.gptmakerTrainingId),
          lt(training.updatedAt, new Date(now.getTime() - SWEEP_GIVE_UP_MS)),
          exists(
            this.db
              .select({ one: sql`1` })
              .from(agent)
              .innerJoin(aiModel, eq(aiModel.id, agent.modelId))
              .where(and(eq(agent.id, training.agentId), eq(aiModel.provider, 'openrouter'))),
          ),
        ),
      )
      .returning({ id: training.id });
    return rows.length;
  }
}
