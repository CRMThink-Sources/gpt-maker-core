import { RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { toLocale } from '@gptmaker/contracts';
import { and, eq } from 'drizzle-orm';
import type Redis from 'ioredis';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { newTraceId, runWithContext } from '../../shared/context/request-context';
import { DB, type Database } from '../../shared/database/database.module';
import { dialogState, tenant } from '../../shared/database/schema/index';
import { QUEUES } from '../../shared/messaging/topology';
import { REDIS } from '../../shared/redis/redis.module';
import { BalanceReader, HandoffNoteUsage } from '../billing';
import { HandoffSummarizer, type HandoffSummary, type HandoffTranscript } from '../engine';
import { handoffNoteText } from './handoff-note-text';
import { HandoffNotePublisher } from './handoff-note.publisher';
import type { HandoffNoteJob } from './handoff-notes';
import { dialogKey } from './inbound-message';

/** Cobre as retentativas da mensagem que pediu a nota (design D2). */
const MARKER_TTL_SECONDS = 24 * 60 * 60;

export function handoffNoteKey(job: HandoffNoteJob): string {
  return `channel:handoff-note:${job.tenantId}:${job.dialogId}:${job.id}`;
}

/**
 * Gera e publica a nota de resumo (spec agent-handoff-note). Melhor esforço e sem retentativa: a
 * transferência já aconteceu. Nenhum texto da conversa ou da nota vai para o log.
 */
@Injectable()
export class HandoffNoteConsumer {
  private readonly logger = new Logger(HandoffNoteConsumer.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly summarizer: HandoffSummarizer,
    private readonly balance: BalanceReader,
    private readonly usage: HandoffNoteUsage,
    private readonly publisher: HandoffNotePublisher,
  ) {}

  @RabbitSubscribe({ queue: QUEUES.channelHandoffNote, createQueueIfNotExists: false })
  async onMessage(job: HandoffNoteJob | undefined): Promise<void> {
    if (!job?.tenantId || !job.agentId || !job.dialogId || !job.id) return;
    const context = {
      traceId: newTraceId(),
      tenantId: job.tenantId,
      agentId: job.agentId,
      dialogId: job.dialogId,
    };
    await runWithContext(context, async () => {
      try {
        await this.process(job);
      } catch (error) {
        this.logger.warn({ error: (error as Error).name }, 'nota da transferência falhou');
      }
    });
  }

  async process(job: HandoffNoteJob): Promise<void> {
    const claimed = await this.redis.set(handoffNoteKey(job), '1', 'EX', MARKER_TTL_SECONDS, 'NX');
    if (claimed !== 'OK') return;

    const [[owner], [state]] = await Promise.all([
      this.db.select({ locale: tenant.locale }).from(tenant).where(eq(tenant.id, job.tenantId)),
      this.db
        .select({ contactName: dialogState.contactName })
        .from(dialogState)
        .where(and(eq(dialogState.tenantId, job.tenantId), eq(dialogState.dialogId, job.dialogId))),
    ]);
    const locale = toLocale(owner?.locale);
    const transcript = await this.summarizer.collect({
      tenantId: job.tenantId,
      agentId: job.agentId,
      dialogId: job.dialogId,
      dialogKey: dialogKey(job),
      triggerText: job.text,
    });
    const text = handoffNoteText({
      locale,
      reason: job.reason,
      contactName: state?.contactName ?? job.contactName ?? null,
      summary: await this.summary(job, transcript, locale),
      transcript,
    });
    if (!(await this.publisher.publish(job, text))) {
      this.logger.warn('nota da transferência não publicada');
    } else {
      this.logger.log('nota da transferência publicada');
    }
  }

  /** `null` = a nota sai sem IA: sem créditos, sem conversa ou modelo falhou (design D4). */
  private async summary(
    job: HandoffNoteJob,
    transcript: HandoffTranscript,
    locale: ReturnType<typeof toLocale>,
  ): Promise<HandoffSummary | null> {
    if (job.reason === 'NO_CREDIT' || transcript.lines.length === 0) return null;
    if ((await this.balance.total(job.tenantId)) <= 0) return null;
    const model = this.env.HANDOFF_NOTE_MODEL;
    try {
      const result = await this.summarizer.summarize(transcript, locale, model);
      await this.usage
        .record({
          tenantId: job.tenantId,
          agentId: job.agentId,
          noteKey: handoffNoteKey(job),
          openrouterModelId: model,
          usage: result.usage,
        })
        .catch((error: unknown) =>
          this.logger.warn({ error: (error as Error).name }, 'custo do resumo não registrado'),
        );
      return result.summary;
    } catch (error) {
      this.logger.warn({ error: (error as Error).name }, 'resumo falhou; nota sem IA');
      return null;
    }
  }
}
