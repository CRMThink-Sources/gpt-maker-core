import { AmqpConnection, Nack } from '@golevelup/nestjs-rabbitmq';
import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { newTraceId, runWithContext } from '../../shared/context/request-context';
import { DB, type Database } from '../../shared/database/database.module';
import { messageLog } from '../../shared/database/schema/index';
import {
  AMQP_CHANNELS,
  CHANNEL_HEADERS,
  channelInboundQueue,
} from '../../shared/messaging/topology';
import { BitrixError } from '../bitrix';
import { ConversationService, isPermanentConversationError } from './conversation.service';
import { InboundBatcher } from './inbound-batcher';
import { parseNotice } from './inbound-batch';
import { type GateDecision, InboundGate } from './inbound-gate';
import type { InboundMessage } from './inbound-message';
import { attemptOf, InboundRetry, type RetryOutcome } from './inbound-retry';
import { DeliveryFailureHandler } from './delivery-failure.handler';
import { NoCreditHandler } from './no-credit.handler';
import { OutOfHoursHandler } from './out-of-hours.handler';
import { noteFor } from './handoff-notes';
import { HumanHandoff } from './human-handoff';
import { PendingHandoffs } from './pending-handoff';
import { ReplyPublisher } from './reply-publisher';

/** Status do `message_log` das mensagens que o gate descarta. */
const SKIP_STATUS = {
  'skip-inactive': 'SKIPPED_INACTIVE',
  'skip-human': 'SKIPPED_HUMAN',
  'crm-outbound': 'SKIPPED_HUMAN',
} as const;

/**
 * Erro que nova tentativa não resolve ⇒ DLQ direto: GPTMaker recusou (ver
 * `isPermanentConversationError`) ou o Bitrix recusou o envio (diálogo inválido, sem permissão,
 * app desinstalado ou sem credencial).
 */
export function isPermanentProcessingError(error: unknown): boolean {
  if (isPermanentConversationError(error)) return true;
  return (
    error instanceof BitrixError &&
    (error.kind === 'API_ERROR' || error.kind === 'UNINSTALLED' || error.kind === 'AUTH_ERROR')
  );
}

/**
 * Worker das mensagens dos chatbots (design D5): um consumidor por partição de
 * `channel.inbound`, uma mensagem por vez (mesmo diálogo em ordem). Passa pelo `InboundGate`;
 * descartadas ficam no `message_log`; liberadas vão ao GPTMaker (`ConversationService`) e a
 * resposta volta ao diálogo (`ReplyPublisher`). Falha transitória ⇒ retentativa escalonada e, no
 * fim, DLQ; erro permanente ⇒ DLQ direto. Na DLQ, o diálogo vai para um operador.
 */
@Injectable()
export class InboundConsumer implements OnApplicationBootstrap {
  private readonly logger = new Logger(InboundConsumer.name);

  constructor(
    private readonly amqp: AmqpConnection,
    private readonly gate: InboundGate,
    private readonly batcher: InboundBatcher,
    private readonly retry: InboundRetry,
    private readonly conversation: ConversationService,
    private readonly replies: ReplyPublisher,
    private readonly noCredit: NoCreditHandler,
    private readonly outOfHours: OutOfHoursHandler,
    private readonly failures: DeliveryFailureHandler,
    private readonly handoffs: PendingHandoffs,
    private readonly handoff: HumanHandoff,
    @Inject(DB) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    if (this.env.APP_ROLE !== 'worker') return;
    for (let index = 0; index < this.env.CHANNEL_INBOUND_PARTITIONS; index++) {
      const queue = channelInboundQueue(index);
      // Sem `await`: com o RabbitMQ fora, o consumidor entra quando a conexão subir.
      void this.amqp
        .createSubscriber<InboundMessage>(
          (message, _raw, headers) => this.onMessage(message, headers),
          { queue, queueOptions: { durable: true, channel: AMQP_CHANNELS.channelInbound } },
          `${InboundConsumer.name}:${queue}`,
        )
        .catch((error: unknown) =>
          this.logger.error({ err: error, queue }, 'consumidor da partição não subiu'),
        );
    }
  }

  async onMessage(
    message: InboundMessage | undefined,
    headers?: Record<string, unknown>,
  ): Promise<Nack | void> {
    if (!message?.tenantId || !message.agentId || !message.dialogId) {
      this.logger.error({ message }, 'mensagem do chatbot fora do formato; descartada');
      return new Nack(false);
    }
    const context = {
      traceId: newTraceId(),
      tenantId: message.tenantId,
      agentId: message.agentId,
      dialogId: message.dialogId,
    };
    // Aviso de fechamento do lote (spec inbound-message-batching): não é uma mensagem nova do
    // cliente, então não passa pelo gate nem pelo `message_log`.
    const notice = parseNotice(headers?.[CHANNEL_HEADERS.batch]);
    if (notice) {
      return runWithContext(context, async () => {
        try {
          await this.batcher.flush(message, notice);
        } catch (error) {
          // Sem como agendar nova tentativa: volta à frente da partição, sem perder a ordem.
          this.logger.error({ err: error }, 'lote não fechado; devolvendo à fila');
          return new Nack(true);
        }
      });
    }
    return runWithContext(context, () => this.process(message, attemptOf(headers)));
  }

  async process(message: InboundMessage, attempt: number): Promise<Nack | void> {
    try {
      const decision = await this.gate.check(message);
      await this.apply(message, decision, attempt);
    } catch (error) {
      let outcome: RetryOutcome;
      try {
        outcome = isPermanentProcessingError(error)
          ? await this.retry.deadLetter(message, attempt, error)
          : await this.retry.retryOrDeadLetter(message, attempt, error);
      } catch (publishError) {
        // Sem como reagendar: volta à frente da partição, sem perder a ordem do diálogo.
        this.logger.error({ err: publishError }, 'retentativa não publicada; devolvendo à fila');
        return new Nack(true);
      }
      // Na DLQ, o cliente não fica sem resposta: o diálogo vai para um operador (sem débito).
      if (outcome.kind === 'dead-letter') {
        await this.failures.handle(message, outcome.attempts, error);
      }
    }
  }

  private async apply(
    message: InboundMessage,
    decision: GateDecision,
    attempt: number,
  ): Promise<void> {
    switch (decision.kind) {
      case 'skip-inactive':
      case 'skip-human':
      case 'crm-outbound':
        await this.db
          .insert(messageLog)
          .values({
            tenantId: message.tenantId,
            agentId: message.agentId,
            dialogId: message.dialogId,
            bitrixMessageId: String(message.messageId),
            direction: 'IN',
            status: SKIP_STATUS[decision.kind],
            attempts: attempt + 1,
          })
          .onConflictDoNothing();
        this.logger.log({ messageId: message.messageId, decision }, 'mensagem não encaminhada');
        if (decision.kind === 'crm-outbound') await this.transferCrmOutbound(message);
        return;
      case 'skip-out-of-hours':
        await this.outOfHours.handle(
          message,
          decision.installationId,
          decision.notice,
          decision.transfer,
          attempt,
        );
        return;
      case 'no-credit':
        await this.noCredit.handle(message, decision.installationId, attempt);
        return;
      case 'forward': {
        const reply = await this.conversation.ask(message, decision.target);
        if (!reply) {
          this.logger.log(
            { messageId: message.messageId },
            'mensagem sem texto nem anexo; ignorada',
          );
          return;
        }
        await this.replies.publish(message, decision.target, reply, attempt);
        // Limite diário do motor interno com transferência: o aviso saiu, agora o humano assume.
        if (reply.handoff) {
          await this.handoff.start({
            tenantId: message.tenantId,
            agentId: message.agentId,
            dialogId: message.dialogId,
            note: noteFor(message, 'LIMIT'),
          });
        }
        await this.handoffAfterReply(message);
        return;
      }
    }
  }

  /**
   * Mensagem do CRM: passa o diálogo ao operador livre. `HumanHandoff.start` marca o diálogo como
   * humano antes de chamar o Bitrix24: sem desfazer, a retentativa daria `skip-human` e a
   * transferência nunca aconteceria.
   */
  private async transferCrmOutbound(message: InboundMessage): Promise<void> {
    const { tenantId, agentId, dialogId } = message;
    try {
      // Sem o texto: a mensagem do CRM é da equipe, não do contato.
      const note = { reason: 'CRM_OUTBOUND' as const, id: `msg:${message.messageId}` };
      await this.handoff.start({ tenantId, agentId, dialogId, note });
    } catch (error) {
      await this.handoff.stop({ tenantId, dialogId }).catch((undoError: unknown) => {
        this.logger.error(
          { err: undoError },
          'não foi possível desfazer a transferência que falhou',
        );
      });
      throw error;
    }
  }

  /**
   * Transferência pedida por uma intenção durante esta resposta: agora que a mensagem do agente
   * saiu, o diálogo vai para o atendente. Falha transitória sobe (a mensagem é retentada; a
   * resposta não sai duas vezes) e o pedido só é apagado depois de feito.
   */
  private async handoffAfterReply(message: InboundMessage): Promise<void> {
    const pending = await this.handoffs.peek(message.tenantId, message.dialogId);
    if (!pending) return;
    await this.handoff.start({
      tenantId: message.tenantId,
      agentId: pending.agentId,
      dialogId: message.dialogId,
      userId: pending.userId,
      lineId: pending.lineId,
      gptmakerChatId: pending.gptmakerChatId,
      note: noteFor(message, 'INTENTION'),
    });
    await this.handoffs.clear(message.tenantId, message.dialogId);
  }
}
