import type { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import { CHANNEL_HEADERS, channelDebounceName, EXCHANGES } from '../../shared/messaging/topology';
import { FakeRedis } from '../../../test/support/fake-redis';
import { parseNotice } from './inbound-batch';
import { batchKey, InboundBatcher } from './inbound-batcher';
import type { InboundMessage } from './inbound-message';

function message(id: number, text: string, dialogId = 'chat1', tenantId = 't1'): InboundMessage {
  return {
    tenantId,
    agentId: 'a1',
    botId: 7,
    dialogId,
    chatId: 1,
    messageId: id,
    text,
    params: null,
    user: { id: 5, name: 'Joao', connector: true },
    chat: {
      type: 'L',
      entityType: 'LINES',
      entityId: 'x',
      entityData1: '',
      entityData2: '',
      entityData3: '',
    },
    language: 'pt',
    receivedAt: new Date().toISOString(),
  };
}

type Published = {
  exchange: string;
  routingKey: string;
  body: InboundMessage;
  headers?: Record<string, unknown>;
};

describe('InboundBatcher', () => {
  let redis: FakeRedis;
  let published: Published[];
  let publishFails: (exchange: string) => boolean;
  let onPublish: ((exchange: string) => Promise<void> | void) | undefined;

  const amqp = {
    publish: async (
      exchange: string,
      routingKey: string,
      body: InboundMessage,
      options?: { headers?: Record<string, unknown> },
    ) => {
      if (publishFails(exchange)) throw new Error(`fila fora do ar (${exchange})`);
      published.push({ exchange, routingKey, body, headers: options?.headers });
      await onPublish?.(exchange);
    },
  } as unknown as AmqpConnection;

  const batcherWith = (env: Partial<Env> = {}) =>
    new InboundBatcher(amqp, redis.asRedis(), {
      CHANNEL_DEBOUNCE_MS: 3000,
      CHANNEL_DEBOUNCE_MAX_MS: 10_000,
      ...env,
    } as Env);

  const notices = () => published.filter((p) => p.exchange === channelDebounceName(3000));
  const delivered = () => published.filter((p) => p.exchange === EXCHANGES.channelInbound);
  const noticeOf = (index: number) =>
    parseNotice(notices()[index]!.headers![CHANNEL_HEADERS.batch])!;

  beforeEach(() => {
    redis = new FakeRedis();
    published = [];
    publishFails = () => false;
    onPublish = undefined;
  });
  afterEach(() => vi.useRealTimers());

  it('mensagem seguida de outra: só o último aviso fecha, com os dois textos', async () => {
    const batcher = batcherWith();
    const first = message(1, 'joaovitor@crmthink.com.br');
    const second = message(2, '1234');
    expect(await batcher.enqueue(first)).toBe('batched');
    expect(await batcher.enqueue(second)).toBe('batched');
    expect(delivered()).toHaveLength(0);
    expect(notices()).toHaveLength(2);
    expect(notices()[0]!.routingKey).toBe('t1:chat1');

    await batcher.flush(first, noticeOf(0));
    expect(delivered()).toHaveLength(0);

    await batcher.flush(second, noticeOf(1));
    expect(delivered()).toHaveLength(1);
    expect(delivered()[0]!.body).toMatchObject({
      text: 'joaovitor@crmthink.com.br\n1234',
      messageId: 2,
    });
    expect(delivered()[0]!.routingKey).toBe('t1:chat1');
    expect(redis.lists.has(batchKey(first))).toBe(false);
  });

  it('mensagem isolada sai ao fim da janela sem alterar o texto', async () => {
    const batcher = batcherWith();
    const only = message(1, 'oi');
    await batcher.enqueue(only);
    await batcher.flush(only, noticeOf(0));
    expect(delivered().map((d) => d.body.text)).toEqual(['oi']);
  });

  it('aviso repetido não entrega de novo', async () => {
    const batcher = batcherWith();
    const only = message(1, 'oi');
    await batcher.enqueue(only);
    await batcher.flush(only, noticeOf(0));
    await batcher.flush(only, noticeOf(0));
    expect(delivered()).toHaveLength(1);
  });

  it('janela 0: publica direto e não toca no Redis', async () => {
    const batcher = batcherWith({ CHANNEL_DEBOUNCE_MS: 0 });
    redis.failing = true;
    expect(await batcher.enqueue(message(1, 'oi'))).toBe('direct');
    expect(delivered()).toHaveLength(1);
    expect(notices()).toHaveLength(0);
  });

  it('Redis fora do ar: a mensagem segue sem espera', async () => {
    const batcher = batcherWith();
    redis.failing = true;
    expect(await batcher.enqueue(message(1, 'oi'))).toBe('direct');
    expect(delivered().map((d) => d.body.text)).toEqual(['oi']);
  });

  it('aviso não agendado: a mensagem sai da lista e o erro sobe', async () => {
    const batcher = batcherWith();
    publishFails = (exchange) => exchange === channelDebounceName(3000);
    const only = message(1, 'oi');
    await expect(batcher.enqueue(only)).rejects.toThrow('fila fora do ar');
    expect(redis.lists.has(batchKey(only))).toBe(false);
  });

  it('diálogos e portais diferentes não se misturam', async () => {
    const batcher = batcherWith();
    const a = message(1, 'a', 'chat1', 't1');
    const b = message(2, 'b', 'chat2', 't1');
    const c = message(3, 'c', 'chat1', 't2');
    for (const m of [a, b, c]) await batcher.enqueue(m);
    await batcher.flush(a, noticeOf(0));
    await batcher.flush(b, noticeOf(1));
    await batcher.flush(c, noticeOf(2));
    expect(delivered().map((d) => d.body.text)).toEqual(['a', 'b', 'c']);
  });

  it('teto: o aviso de uma mensagem que não é a última fecha o lote velho', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-09T14:02:00Z'));
    const batcher = batcherWith();
    const first = { ...message(1, 'a'), receivedAt: new Date().toISOString() };
    await batcher.enqueue(first);
    vi.setSystemTime(new Date('2026-12-09T14:02:08Z'));
    const second = message(2, 'b');
    await batcher.enqueue(second);
    vi.setSystemTime(new Date('2026-12-09T14:02:10Z'));
    const third = message(3, 'c');
    await batcher.enqueue(third);
    vi.setSystemTime(new Date('2026-12-09T14:02:11Z'));
    await batcher.flush(second, noticeOf(1));
    expect(delivered().map((d) => d.body.text)).toEqual(['a\nb\nc']);
  });

  it('mensagem que chega durante o fechamento forma o próximo lote', async () => {
    const batcher = batcherWith();
    const first = message(1, 'a');
    await batcher.enqueue(first);
    const late = message(2, 'b');
    onPublish = async (exchange) => {
      if (exchange === EXCHANGES.channelInbound) {
        onPublish = undefined;
        await batcher.enqueue(late);
      }
    };
    await batcher.flush(first, noticeOf(0));
    expect(delivered().map((d) => d.body.text)).toEqual(['a']);
    await batcher.flush(late, noticeOf(1));
    expect(delivered().map((d) => d.body.text)).toEqual(['a', 'b']);
  });

  it('lote não entregue: novo aviso com tentativa maior, sem apagar a lista', async () => {
    const batcher = batcherWith();
    const only = message(1, 'oi');
    await batcher.enqueue(only);
    publishFails = (exchange) => exchange === EXCHANGES.channelInbound;
    await batcher.flush(only, noticeOf(0));
    expect(notices()).toHaveLength(2);
    expect(noticeOf(1)).toEqual({ seq: noticeOf(0).seq, attempt: 1 });
    expect(redis.lists.get(batchKey(only))).toHaveLength(1);
  });

  it('esgotadas as tentativas, as mensagens seguem uma a uma', async () => {
    const batcher = batcherWith();
    const first = message(1, 'a');
    const second = message(2, 'b');
    await batcher.enqueue(first);
    await batcher.enqueue(second);
    // Primeira tentativa de entregar o lote falha; a última (attempt 2) cai no envio individual.
    let calls = 0;
    publishFails = (exchange) => exchange === EXCHANGES.channelInbound && calls++ === 0;
    await batcher.flush(second, { seq: noticeOf(1).seq, attempt: 2 });
    expect(delivered().map((d) => d.body.text)).toEqual(['a', 'b']);
    expect(redis.lists.has(batchKey(first))).toBe(false);
  });
});
