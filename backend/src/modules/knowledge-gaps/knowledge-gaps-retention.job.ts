import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type Redis from 'ioredis';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { newTraceId, runWithContext } from '../../shared/context/request-context';
import { DistributedLock } from '../../shared/redis/distributed-lock';
import { REDIS } from '../../shared/redis/redis.module';
import { KnowledgeGapsRepository } from './knowledge-gaps.repository';

export const GAP_BATCH_SIZE = 1000;
/** Teto por rodada: um backlog grande é consumido nas rodadas seguintes, sem prender o banco. */
const MAX_BATCHES_PER_RUN = 50;
const DAY_MS = 86_400_000;

/**
 * Retenção das lacunas (spec agent-unanswered-questions, design D8): a cada hora apaga, em lotes e
 * em qualquer estado, as lacunas mais antigas que `ENGINE_HISTORY_RETENTION_DAYS`, o mesmo prazo
 * do histórico. Job próprio porque o `engine` não importa este módulo.
 */
@Injectable()
export class KnowledgeGapsRetentionJob {
  private readonly logger = new Logger(KnowledgeGapsRetentionJob.name);
  private readonly lock: DistributedLock;

  constructor(
    private readonly repository: KnowledgeGapsRepository,
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) redis: Redis,
  ) {
    this.lock = new DistributedLock(redis);
  }

  @Cron('29 * * * *', { name: 'knowledge-gaps-retention' })
  async run(): Promise<void> {
    await runWithContext({ traceId: newTraceId() }, async () => {
      try {
        const outcome = await this.lock.runExclusive(
          'job:knowledge-gaps-retention',
          30 * 60_000,
          () => this.purge(),
        );
        if (outcome.ran && outcome.result) {
          this.logger.log({ count: outcome.result }, 'lacunas vencidas apagadas');
        }
      } catch (error) {
        this.logger.error({ err: error }, 'job de retenção das lacunas falhou');
      }
    });
  }

  async purge(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.env.ENGINE_HISTORY_RETENTION_DAYS * DAY_MS);
    let total = 0;
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
      const deleted = await this.repository.purgeOlderThan(cutoff, GAP_BATCH_SIZE);
      total += deleted;
      if (deleted < GAP_BATCH_SIZE) break;
    }
    return total;
  }
}
