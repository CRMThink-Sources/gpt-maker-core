import { Injectable, Logger } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type Redis from 'ioredis';
import { newTraceId, runWithContext } from '../../shared/context/request-context';
import { DistributedLock } from '../../shared/redis/distributed-lock';
import { REDIS } from '../../shared/redis/redis.module';
import { InactivityService } from './inactivity.service';

/** Varre a inatividade dos diálogos a cada minuto (design D1); o lock evita rodar em dobro. */
@Injectable()
export class InactivityJob {
  private readonly logger = new Logger(InactivityJob.name);
  private readonly lock: DistributedLock;

  constructor(
    private readonly service: InactivityService,
    @Inject(REDIS) redis: Redis,
  ) {
    this.lock = new DistributedLock(redis);
  }

  @Cron('* * * * *', { name: 'agent-inactivity' })
  async run(): Promise<void> {
    await runWithContext({ traceId: newTraceId() }, async () => {
      try {
        const outcome = await this.lock.runExclusive('job:agent-inactivity', 55_000, () =>
          this.service.run(),
        );
        if (outcome.ran && outcome.result && outcome.result.executed + outcome.result.failed > 0) {
          this.logger.log(outcome.result, 'varredura de inatividade concluída');
        }
      } catch (error) {
        this.logger.error({ err: error }, 'job de inatividade falhou');
      }
    });
  }
}
