import { setTimeout as sleep } from 'node:timers/promises';
import { Nack, RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { desc, eq, sql } from 'drizzle-orm';
import { newTraceId, runWithContext } from '../../shared/context/request-context';
import { DB, type Database } from '../../shared/database/database.module';
import { aiModel, aiPricingSetting, engineUsage } from '../../shared/database/schema/index';
import { QUEUES } from '../../shared/messaging/topology';
import { CreditAlerts } from './credit-alerts';
import {
  engineMarginLossTotal,
  estimateCostUsd,
  marginOf,
  type EngineUsageEvent,
} from './engine-usage';
import { LedgerService, type OperationResult } from './ledger.service';

/** Pausa antes de devolver à fila um evento que falhou (banco fora), para não girar em falso. */
const REQUEUE_PAUSE_MS = 2_000;

/**
 * `usage.response`: uma resposta do agente entregue ao cliente, publicada pelo canal (9.6) em
 * `usage.events` e debitada aqui.
 */
export interface UsageResponseEvent {
  /** Mensagem do cliente respondida: `tenantId:botId:messageId` (chave da idempotência). */
  messageId: string;
  tenantId: string;
  agentId: string;
  dialogId: string;
  modelCode: string;
  /** Id da resposta no Bitrix (ausente no teste do agente, que não passa pelo Bitrix). */
  replyMessageId?: number | null;
  respondedAt: string;
  /** `test`: resposta de conversa de teste do app (spec agent-test-chat); padrão `channel`. */
  source?: 'channel' | 'test';
  /**
   * Tokens medidos pelo motor interno (o GPTMaker não informa). Só vira linha em `engine_usage`;
   * o débito continua sendo o custo fixo por resposta do modelo, sem depender disto.
   */
  usage?: EngineUsageEvent;
}

export type UsageDebitOutcome = 'debited' | 'duplicate' | 'unknown-model';

/**
 * Débito por resposta entregue (spec credit-billing: débito por resposta com créditos reais): o
 * custo vigente do modelo no catálogo no momento do processamento, em cascata nas carteiras,
 * guardando modelo e custo. Idempotente pela mensagem (`msg:<tenant>:<bot>:<mensagem>`).
 * Modelo fora do catálogo não debita e alerta: a reconciliação diária (14.x) corrige pelo
 * consumo real.
 */
@Injectable()
export class UsageDebitConsumer {
  private readonly logger = new Logger(UsageDebitConsumer.name);

  constructor(
    private readonly ledger: LedgerService,
    private readonly alerts: CreditAlerts,
    @Inject(DB) private readonly db: Database,
  ) {}

  @RabbitSubscribe({ queue: QUEUES.usageResponse, createQueueIfNotExists: false })
  async onMessage(event: UsageResponseEvent | undefined): Promise<Nack | void> {
    if (!event?.messageId || !event.tenantId || !event.modelCode) {
      this.logger.error({ event }, 'usage.response fora do formato; descartado');
      return new Nack(false);
    }
    const context = { traceId: newTraceId(), tenantId: event.tenantId, agentId: event.agentId };
    return runWithContext(context, async () => {
      try {
        await this.debit(event);
      } catch (error) {
        this.logger.error({ messageId: event.messageId, err: error }, 'débito da resposta falhou');
        await sleep(REQUEUE_PAUSE_MS);
        return new Nack(true);
      }
    });
  }

  async debit(event: UsageResponseEvent): Promise<UsageDebitOutcome> {
    const { outcome, cost } = await this.applyDebit(event);
    // Também na reentrega: se a gravação do uso falhou depois do débito, a nova tentativa a refaz.
    if (outcome !== 'unknown-model' && event.usage && cost !== null) {
      // Telemetria: o débito já está feito. Erro aqui (ex.: agente removido) não pode reenfileirar
      // a mensagem para sempre nem atrasar a fila de uso; vira alerta.
      try {
        await this.recordUsage(event, event.usage, cost);
      } catch (error) {
        this.logger.error(
          { alert: true, messageId: event.messageId, err: error },
          'uso do motor interno não gravado; débito mantido',
        );
      }
    }
    return outcome;
  }

  private async applyDebit(
    event: UsageResponseEvent,
  ): Promise<{ outcome: UsageDebitOutcome; cost: number | null }> {
    const cost = await this.currentCost(event.modelCode);
    if (cost === null) {
      this.logger.error(
        { alert: true, messageId: event.messageId, modelCode: event.modelCode },
        'modelo da resposta fora do catálogo; sem débito (a reconciliação corrige)',
      );
      return { outcome: 'unknown-model', cost: null };
    }
    const result: OperationResult = await this.ledger.debit({
      tenantId: event.tenantId,
      key: `msg:${event.messageId}`,
      amount: cost,
      modelCode: event.modelCode,
      unitCost: cost,
      agentId: event.agentId,
      refType: event.source === 'test' ? 'test_message' : 'message',
      refId: event.messageId,
      createdBy: 'system:usage',
    });
    if (!result.applied) return { outcome: 'duplicate', cost };
    this.logger.log(
      { messageId: event.messageId, cost, balance: result.balance.total },
      'resposta debitada',
    );
    // 80% e saldo zerado: uma vez por ciclo (11.5).
    await this.alerts.afterDebit(event.tenantId, result.balance);
    return { outcome: 'debited', cost };
  }

  /**
   * Uma linha por mensagem em `engine_usage` (chave única ⇒ idempotente) e, só na primeira
   * gravação, a métrica de margem: custo estimado em reais acima do valor dos créditos debitados.
   */
  private async recordUsage(
    event: UsageResponseEvent,
    usage: EngineUsageEvent,
    creditsDebited: number,
  ): Promise<void> {
    const [model] = await this.db
      .select({
        id: aiModel.id,
        pricePromptUsd: aiModel.pricePromptUsd,
        priceCompletionUsd: aiModel.priceCompletionUsd,
      })
      .from(aiModel)
      .where(eq(aiModel.code, event.modelCode))
      .orderBy(sql`${aiModel.deletedAt} is not null`, desc(aiModel.deletedAt))
      .limit(1);
    if (!model) return;
    // Custo da resposta = tokens do modelo × preço gravado + embedding da busca + mídia lida.
    const embeddingCostUsd = usage.embeddingCostUsd ?? 0;
    const mediaCostUsd = usage.mediaCostUsd ?? 0;
    const estimated =
      estimateCostUsd(usage, {
        pricePromptUsd: model.pricePromptUsd === null ? null : Number(model.pricePromptUsd),
        priceCompletionUsd:
          model.priceCompletionUsd === null ? null : Number(model.priceCompletionUsd),
      }) +
      embeddingCostUsd +
      mediaCostUsd;
    const inserted = await this.db
      .insert(engineUsage)
      .values({
        tenantId: event.tenantId,
        agentId: event.agentId,
        modelId: model.id,
        messageId: event.messageId,
        source: event.source ?? 'channel',
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        embeddingTokens: usage.embeddingTokens ?? 0,
        embeddingCostUsd: embeddingCostUsd.toFixed(12),
        mediaCostUsd: mediaCostUsd.toFixed(12),
        audioSeconds: (usage.audioSeconds ?? 0).toFixed(3),
        estimatedCostUsd: estimated.toFixed(12),
        reportedCostUsd: usage.reportedCostUsd == null ? null : usage.reportedCostUsd.toFixed(12),
      })
      .onConflictDoNothing({ target: engineUsage.messageId })
      .returning({ id: engineUsage.id });
    if (inserted.length === 0) return;

    const [pricing] = await this.db.select().from(aiPricingSetting).limit(1);
    if (!pricing) return;
    const margin = marginOf({
      estimatedCostUsd: estimated,
      usdBrl: Number(pricing.usdBrl),
      creditsDebited,
      creditValueBrl: Number(pricing.creditValueBrl),
    });
    if (margin.loss) {
      engineMarginLossTotal.inc({ model: event.modelCode });
      this.logger.warn(
        {
          alert: true,
          messageId: event.messageId,
          modelCode: event.modelCode,
          marginBrl: margin.marginBrl,
        },
        'resposta do motor interno com custo acima dos créditos debitados',
      );
    }
  }

  /** Custo do modelo agora: o não removido com o código; senão o removido mais recente. */
  private async currentCost(code: string): Promise<number | null> {
    const [row] = await this.db
      .select({ credits: aiModel.creditsPerResponse })
      .from(aiModel)
      .where(eq(aiModel.code, code))
      .orderBy(sql`${aiModel.deletedAt} is not null`, desc(aiModel.deletedAt))
      .limit(1);
    return row?.credits ?? null;
  }
}
