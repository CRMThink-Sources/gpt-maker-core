import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type Redis from 'ioredis';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { newTraceId, runWithContext } from '../../shared/context/request-context';
import { DistributedLock } from '../../shared/redis/distributed-lock';
import { REDIS } from '../../shared/redis/redis.module';
import { ToolCallRepository } from './tool-call.repository';

export const TOOL_CALL_BATCH_SIZE = 1000;
/** Teto por rodada: um backlog grande é consumido nas rodadas seguintes, sem prender o banco. */
const MAX_BATCHES_PER_RUN = 50;
const DAY_MS = 86_400_000;

/**
 * Retenção dos registros de ferramenta (spec engine-tool-call-log; design D6): a cada hora apaga,
 * em lotes, os registros mais antigos que `ENGINE_TOOL_CALL_RETENTION_DAYS`.
 */
@Injectable()
export class ToolCallRetentionJob {
  private readonly logger = new Logger(ToolCallRetentionJob.name);
  private readonly lock: DistributedLock;

  constructor(
    private readonly repository: ToolCallRepository,
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) redis: Redis,
  ) {
    this.lock = new DistributedLock(redis);
  }

  @Cron('41 * * * *', { name: 'tool-call-retention' })
  async run(): Promise<void> {
    await runWithContext({ traceId: newTraceId() }, async () => {
      try {
        const outcome = await this.lock.runExclusive('job:tool-call-retention', 30 * 60_000, () =>
          this.purge(),
        );
        if (outcome.ran && outcome.result) {
          this.logger.log({ count: outcome.result }, 'registros de ferramenta vencidos apagados');
        }
      } catch (error) {
        this.logger.error({ err: error }, 'job de retenção dos registros de ferramenta falhou');
      }
    });
  }

  async purge(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.env.ENGINE_TOOL_CALL_RETENTION_DAYS * DAY_MS);
    let total = 0;
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
      const deleted = await this.repository.purgeOlderThan(cutoff, TOOL_CALL_BATCH_SIZE);
      total += deleted;
      if (deleted < TOOL_CALL_BATCH_SIZE) break;
    }
    return total;
  }
}
