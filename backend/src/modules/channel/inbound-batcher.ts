import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { CHANNEL_HEADERS, channelDebounceName, EXCHANGES } from '../../shared/messaging/topology';
import { REDIS } from '../../shared/redis/redis.module';
import {
  type BatchItem,
  type BatchNotice,
  decideFlush,
  mergeInboundMessages,
  serializeNotice,
} from './inbound-batch';
import { dialogKey, type InboundMessage } from './inbound-message';
import { messageIdOf } from './inbound-retry';

/** Proteção: lista e sequência de um diálogo não ficam para sempre se o aviso se perder. */
const BATCH_TTL_SECONDS = 60 * 60;
/** Tentativas de publicar o lote unido antes de mandar as mensagens uma a uma. */
const MAX_FLUSH_ATTEMPTS = 3;

export type EnqueueOutcome = 'batched' | 'direct';

/**
 * Junta as mensagens seguidas do cliente num diálogo (spec inbound-message-batching, design
 * D1–D6). A API grava a mensagem numa lista Redis do diálogo e agenda um aviso na fila de espera
 * `channel.debounce.<ms>ms`; o aviso volta pela partição do diálogo e o worker, se aquela era a
 * última mensagem (ou o lote chegou ao teto), publica uma só `InboundMessage` com os textos
 * juntos. Sem junção, sem Redis ou sem aviso agendado, a mensagem segue direto, como antes.
 */
@Injectable()
export class InboundBatcher {
  private readonly logger = new Logger(InboundBatcher.name);

  constructor(
    private readonly amqp: AmqpConnection,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  get enabled(): boolean {
    return this.env.CHANNEL_DEBOUNCE_MS > 0;
  }

  /** Entrada do webhook. Só lança se nem a fila aceitar a mensagem (o Bitrix reenvia). */
  async enqueue(message: InboundMessage): Promise<EnqueueOutcome> {
    if (!this.enabled) {
      await this.publish(message);
      return 'direct';
    }
    const listKey = batchKey(message);
    let item: string;
    let seq: number;
    try {
      seq = await this.redis.incr(`${listKey}:seq`);
      item = JSON.stringify({ seq, message } satisfies BatchItem);
      await this.redis.rpush(listKey, item);
      await this.redis.expire(listKey, BATCH_TTL_SECONDS);
      await this.redis.expire(`${listKey}:seq`, BATCH_TTL_SECONDS);
    } catch (error) {
      this.logger.warn({ err: error }, 'junção indisponível; mensagem segue sem espera');
      await this.publish(message);
      return 'direct';
    }
    try {
      await this.scheduleFlush(message, { seq, attempt: 0 });
    } catch (error) {
      // Sem aviso a mensagem ficaria presa na lista: sai dela e o erro sobe para o Bitrix reenviar.
      await this.redis.lrem(listKey, 1, item).catch(() => undefined);
      throw error;
    }
    return 'batched';
  }

  /**
   * Aviso de fechamento recebido pelo worker (`message` é a que agendou o aviso: dá o diálogo).
   * Lança se não conseguir entregar nem o aviso de nova tentativa; o consumidor devolve à fila.
   */
  async flush(message: InboundMessage, notice: BatchNotice): Promise<void> {
    const listKey = batchKey(message);
    const items = parseItems(await this.redis.lrange(listKey, 0, -1));
    const decision = decideFlush({
      notice,
      items,
      now: Date.now(),
      maxMs: this.env.CHANNEL_DEBOUNCE_MAX_MS,
    });
    if (decision === 'ignore') {
      this.logger.debug({ seq: notice.seq, pending: items.length }, 'aviso do lote ignorado');
      return;
    }
    const messages = items.map((entry) => entry.message);
    try {
      await this.publish(mergeInboundMessages(messages));
    } catch (error) {
      if (notice.attempt + 1 < MAX_FLUSH_ATTEMPTS) {
        this.logger.warn({ err: error, attempt: notice.attempt + 1 }, 'lote não entregue; de novo');
        await this.scheduleFlush(message, { seq: notice.seq, attempt: notice.attempt + 1 });
        return;
      }
      this.logger.error(
        { err: error, messages: messages.length },
        'lote não entregue; mensagens seguem uma a uma',
      );
      for (const single of messages) await this.publish(single);
    }
    // Só depois de entregue sai da lista; o que chegou durante o fechamento fica para o próximo.
    await this.redis.ltrim(listKey, items.length, -1);
    this.logger.log({ messages: messages.length }, 'mensagens do cliente juntadas');
  }

  private async scheduleFlush(message: InboundMessage, notice: BatchNotice): Promise<void> {
    await this.amqp.publish(
      channelDebounceName(this.env.CHANNEL_DEBOUNCE_MS),
      dialogKey(message),
      message,
      {
        persistent: true,
        messageId: messageIdOf(message),
        headers: { [CHANNEL_HEADERS.batch]: serializeNotice(notice) },
      },
    );
  }

  private async publish(message: InboundMessage): Promise<void> {
    await this.amqp.publish(EXCHANGES.channelInbound, dialogKey(message), message, {
      persistent: true,
      messageId: messageIdOf(message),
    });
  }
}

/** Lista do diálogo (e, com `:seq`, o contador). Por portal: dois portais não se misturam. */
export function batchKey(message: Pick<InboundMessage, 'tenantId' | 'dialogId'>): string {
  return `channel:batch:${dialogKey(message)}`;
}

function parseItems(raw: string[]): BatchItem[] {
  const items: BatchItem[] = [];
  for (const entry of raw) {
    try {
      const item = JSON.parse(entry) as BatchItem;
      if (item?.message && Number.isInteger(item.seq)) items.push(item);
    } catch {
      // Entrada corrompida: some no próximo `LTRIM`; não derruba o lote.
    }
  }
  return items;
}
