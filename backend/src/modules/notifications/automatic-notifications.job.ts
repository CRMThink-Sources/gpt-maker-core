import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type Redis from 'ioredis';
import { newTraceId, runWithContext } from '../../shared/context/request-context';
import { DistributedLock } from '../../shared/redis/distributed-lock';
import { REDIS } from '../../shared/redis/redis.module';
import { AutomaticNotificationsService } from './automatic-notifications.service';

/** Avalia as regras de aviso automático de hora em hora (design 3); o lock evita rodar em dobro. */
@Injectable()
export class AutomaticNotificationsJob {
  private readonly logger = new Logger(AutomaticNotificationsJob.name);
  private readonly lock: DistributedLock;

  constructor(
    private readonly service: AutomaticNotificationsService,
    @Inject(REDIS) redis: Redis,
  ) {
    this.lock = new DistributedLock(redis);
  }

  @Cron('5 * * * *', { name: 'automatic-notifications' })
  async run(): Promise<void> {
    await runWithContext({ traceId: newTraceId() }, async () => {
      try {
        const outcome = await this.lock.runExclusive(
          'job:automatic-notifications',
          10 * 60_000,
          () => this.service.run(),
        );
        if (outcome.ran && outcome.result?.enqueued) {
          this.logger.log(outcome.result, 'avisos automáticos enfileirados');
        }
      } catch (error) {
        this.logger.error({ err: error }, 'job de avisos automáticos falhou');
      }
    });
  }
}
