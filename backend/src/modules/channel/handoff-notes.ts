import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { DB, type Database } from '../../shared/database/database.module';
import { agent, aiModel } from '../../shared/database/schema/index';
import { QUEUES } from '../../shared/messaging/topology';
import { engineOf } from '../models';
import type { InboundMessage } from './inbound-message';

export type HandoffReason =
  'INTENTION' | 'LIMIT' | 'INACTIVITY' | 'OUT_OF_HOURS' | 'CRM_OUTBOUND' | 'NO_CREDIT' | 'FAILURE';

export interface HandoffNoteRequest {
  reason: HandoffReason;
  /** Identifica a transferência: a retentativa repete o id, uma nova transferência não. */
  id: string;
  /** Mensagem que provocou a transferência. */
  text?: string;
  contactName?: string;
}

export interface HandoffNoteJob extends HandoffNoteRequest {
  tenantId: string;
  agentId: string;
  dialogId: string;
}

/** Pedido de nota de uma transferência provocada por uma mensagem do contato. */
export function noteFor(message: InboundMessage, reason: HandoffReason): HandoffNoteRequest {
  return {
    reason,
    id: `msg:${message.messageId}`,
    text: message.text,
    contactName: message.user?.name,
  };
}

/**
 * Pede a nota de resumo depois de uma transferência (spec agent-handoff-note). Só para agente de
 * motor interno. Nunca lança: a nota não pode interferir na transferência (design D1).
 */
@Injectable()
export class HandoffNotes {
  private readonly logger = new Logger(HandoffNotes.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(DB) private readonly db: Database,
    private readonly amqp: AmqpConnection,
  ) {}

  async request(job: HandoffNoteJob): Promise<void> {
    // Só diálogo de Linha Aberta (`chat123`) tem onde receber a nota.
    if (!this.env.HANDOFF_NOTE_ENABLED || !/^chat\d+$/.test(job.dialogId)) return;
    try {
      const [row] = await this.db
        .select({ provider: aiModel.provider })
        .from(agent)
        .innerJoin(aiModel, eq(aiModel.id, agent.modelId))
        .where(and(eq(agent.id, job.agentId), eq(agent.tenantId, job.tenantId)));
      if (!row || engineOf(row) !== 'internal') return;
      await this.amqp.publish('', QUEUES.channelHandoffNote, job, { persistent: true });
    } catch (error) {
      // Só o nome do erro: a mensagem pode carregar o texto da conversa.
      this.logger.warn(
        { dialogId: job.dialogId, error: (error as Error).name },
        'nota da transferência não enfileirada',
      );
    }
  }
}
