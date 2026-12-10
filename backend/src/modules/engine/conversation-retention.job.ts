import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type Redis from 'ioredis';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { newTraceId, runWithContext } from '../../shared/context/request-context';
import { DistributedLock } from '../../shared/redis/distributed-lock';
import { REDIS } from '../../shared/redis/redis.module';
import { ConversationHistoryRepository } from './conversation-history.repository';
import { CallPayloadRepository } from './call-payload.repository';
import { EngineFailureRepository } from './engine-failure.repository';

const BATCH_SIZE = 1000;
/** Teto por rodada: um backlog grande é consumido nas rodadas seguintes, sem prender o banco. */
const MAX_BATCHES_PER_RUN = 50;
const DAY_MS = 86_400_000;

/**
 * Retenção do histórico do motor interno (spec internal-engine; design D9): a cada hora apaga, em
 * lotes, as mensagens mais antigas que `ENGINE_HISTORY_RETENTION_DAYS`.
 */
@Injectable()
export class ConversationRetentionJob {
  private readonly logger = new Logger(ConversationRetentionJob.name);
  private readonly lock: DistributedLock;

  constructor(
    private readonly repository: ConversationHistoryRepository,
    private readonly failures: EngineFailureRepository,
    private readonly payloads: CallPayloadRepository,
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) redis: Redis,
  ) {
    this.lock = new DistributedLock(redis);
  }

  @Cron('17 * * * *', { name: 'conversation-retention' })
  async run(): Promise<void> {
    await runWithContext({ traceId: newTraceId() }, async () => {
      try {
        const outcome = await this.lock.runExclusive(
          'job:conversation-retention',
          30 * 60_000,
          () => this.purge(),
        );
        if (outcome.ran && outcome.result) {
          this.logger.log({ count: outcome.result }, 'histórico vencido apagado');
        }
      } catch (error) {
        this.logger.error({ err: error }, 'job de retenção do histórico falhou');
      }
    });
  }

  async purge(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.env.ENGINE_HISTORY_RETENTION_DAYS * DAY_MS);
    let total = 0;
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
      const deleted = await this.repository.deleteOlderThan(cutoff, BATCH_SIZE);
      total += deleted;
      if (deleted < BATCH_SIZE) break;
    }
    // Os registros de falha de resposta seguem a mesma retenção (spec engine-call-trace).
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
      const deleted = await this.failures.deleteOlderThan(cutoff, BATCH_SIZE);
      total += deleted;
      if (deleted < BATCH_SIZE) break;
    }
    // O conteúdo das chamadas ao modelo tem retenção própria, bem mais curta (spec
    // engine-call-payload); não entra na contagem do histórico apagado.
    const payloadCutoff = new Date(
      now.getTime() - this.env.ENGINE_CALL_PAYLOAD_RETENTION_DAYS * DAY_MS,
    );
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
      const deleted = await this.payloads.deleteOlderThan(payloadCutoff, BATCH_SIZE);
      if (deleted < BATCH_SIZE) break;
    }
    // O nome do contato mora em `dialog_state`, que esta rotina não apaga: sem isso ele
    // sobreviveria às mensagens (spec agent-chats, "Nome do contato da conversa").
    if (total > 0) await this.repository.clearOrphanContactNames();
    return total;
  }
}
