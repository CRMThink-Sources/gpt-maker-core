import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { StartedRabbitMQContainer } from '@testcontainers/rabbitmq';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import Redis from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConfigModule } from '../../src/config/config.module';
import { loadEnv } from '../../src/config/env';
import { CHANNEL_HEADERS } from '../../src/shared/messaging/topology';
import { parseNotice } from '../../src/modules/channel/inbound-batch';
import { InboundBatcher } from '../../src/modules/channel/inbound-batcher';
import type { InboundMessage } from '../../src/modules/channel/inbound-message';
import { MessagingModule } from '../../src/shared/messaging/messaging.module';
import { channelInboundQueue, channelDebounceName } from '../../src/shared/messaging/topology';
import { REDIS } from '../../src/shared/redis/redis.module';
import { startRabbitMQ } from '../support/rabbitmq';

const PARTITIONS = 4;
const WINDOW_MS = 400;
const partitions = Array.from({ length: PARTITIONS }, (_, index) => channelInboundQueue(index));

type Delivered = { body: InboundMessage; headers: Record<string, unknown> };

// Junção das mensagens seguidas (spec inbound-message-batching) com RabbitMQ e Redis reais: a
// fila de espera tem de devolver o aviso à partição do diálogo, em ordem.
describe('junção das mensagens seguidas do cliente', () => {
  let rabbit: StartedRabbitMQContainer;
  let redisContainer: StartedRedisContainer;
  let app: INestApplicationContext;
  let amqp: AmqpConnection;
  let redis: Redis;
  let batcher: InboundBatcher;

  const message = (id: number, text: string, dialogId: string): InboundMessage => ({
    tenantId: 'tenant-1',
    agentId: randomUUID(),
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
      entityId: '',
      entityData1: '',
      entityData2: '',
      entityData3: '',
    },
    language: 'pt',
    receivedAt: new Date().toISOString(),
  });

  async function drain(): Promise<Delivered[]> {
    const found: Delivered[] = [];
    for (const queue of partitions) {
      for (;;) {
        const got = await amqp.channel.get(queue, { noAck: true });
        if (!got) break;
        found.push({
          body: JSON.parse(got.content.toString()) as InboundMessage,
          headers: (got.properties.headers ?? {}) as Record<string, unknown>,
        });
      }
    }
    return found;
  }

  /** Avisos e mensagens que chegaram às partições; para quando passa do prazo. */
  async function collect(untilMs: number): Promise<Delivered[]> {
    const all: Delivered[] = [];
    const deadline = Date.now() + untilMs;
    while (Date.now() < deadline) {
      all.push(...(await drain()));
      await sleep(50);
    }
    return all;
  }

  /** Faz o papel do consumidor do worker: avisos fecham o lote; o resto é o que o agente recebe. */
  async function runWorker(untilMs: number): Promise<InboundMessage[]> {
    const toAgent: InboundMessage[] = [];
    const deadline = Date.now() + untilMs;
    while (Date.now() < deadline) {
      for (const item of await drain()) {
        const notice = parseNotice(item.headers[CHANNEL_HEADERS.batch]);
        if (notice) await batcher.flush(item.body, notice);
        else toAgent.push(item.body);
      }
      await sleep(50);
    }
    return toAgent;
  }

  beforeAll(async () => {
    [rabbit, redisContainer] = await Promise.all([
      startRabbitMQ(),
      new RedisContainer('redis:7-alpine').start(),
    ]);
    const env = loadEnv({
      NODE_ENV: 'test',
      LOG_LEVEL: 'warn',
      DATABASE_URL: 'postgres://u:p@localhost:1/db',
      REDIS_URL: redisContainer.getConnectionUrl(),
      RABBITMQ_URL: rabbit.getAmqpUrl(),
      DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      GPTMAKER_API_TOKEN: 't',
      GPTMAKER_WORKSPACE_ID: 'ws',
      PLATFORM_URL: 'http://127.0.0.1:1',
      APP_CODE: 'crmthink.thinkflow',
      PLATFORM_API_KEY: 'k',
      PLATFORM_WEBHOOK_SECRETS: 's',
      STORAGE_ENDPOINT: 'http://127.0.0.1:1',
      STORAGE_ACCESS_KEY: 'k',
      STORAGE_SECRET_KEY: 's',
      CHANNEL_INBOUND_PARTITIONS: String(PARTITIONS),
      CHANNEL_DEBOUNCE_MS: String(WINDOW_MS),
      CHANNEL_DEBOUNCE_MAX_MS: '3000',
    });
    redis = new Redis(redisContainer.getConnectionUrl());
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(env), MessagingModule],
      providers: [InboundBatcher, { provide: REDIS, useValue: redis }],
    }).compile();
    app = await moduleRef.init();
    amqp = app.get(AmqpConnection);
    await amqp.managedConnection.connect();
    for (let i = 0; i < 100; i++) {
      try {
        await amqp.channel.checkQueue(channelDebounceName(WINDOW_MS));
        break;
      } catch {
        await sleep(100);
      }
    }
    batcher = app.get(InboundBatcher);
  }, 120_000);

  beforeEach(async () => {
    await drain();
    await redis.flushall();
  });

  afterAll(async () => {
    await app?.close();
    redis?.disconnect();
    await Promise.all([rabbit?.stop(), redisContainer?.stop()]);
  });

  it('declara a fila de espera do lote com a janela no nome', async () => {
    await expect(amqp.channel.checkQueue(channelDebounceName(WINDOW_MS))).resolves.toBeDefined();
  });

  it('duas mensagens seguidas chegam ao agente como uma só, depois da janela', async () => {
    await batcher.enqueue(message(1, 'joaovitor@crmthink.com.br', 'chat-a'));
    await batcher.enqueue(message(2, '1234', 'chat-a'));
    // Antes da janela nada chega ao agente.
    expect(await runWorker(WINDOW_MS / 2)).toEqual([]);
    const toAgent = await runWorker(WINDOW_MS * 3);
    expect(toAgent).toHaveLength(1);
    expect(toAgent[0]).toMatchObject({ text: 'joaovitor@crmthink.com.br\n1234', messageId: 2 });
  });

  it('diálogos diferentes não se misturam', async () => {
    await batcher.enqueue(message(1, 'a', 'chat-b'));
    await batcher.enqueue(message(2, 'b', 'chat-c'));
    const toAgent = await runWorker(WINDOW_MS * 3);
    expect(toAgent.map((m) => m.text).sort()).toEqual(['a', 'b']);
  });

  it('cliente que não para de escrever: o teto fecha o lote', async () => {
    // Mensagens a cada 250 ms (< janela): sem o teto de 3 s o lote nunca fecharia.
    for (let id = 1; id <= 16; id++) {
      await batcher.enqueue(message(id, `m${id}`, 'chat-d'));
      await sleep(250);
    }
    const toAgent = await runWorker(WINDOW_MS * 4);
    expect(toAgent.length).toBeGreaterThanOrEqual(2);
    expect(
      toAgent
        .map((m) => m.text)
        .join('\n')
        .split('\n'),
    ).toHaveLength(16);
  }, 30_000);

  it('o aviso que vence a espera volta à partição do diálogo', async () => {
    await batcher.enqueue(message(1, 'oi', 'chat-e'));
    const arrived = await collect(WINDOW_MS * 3);
    expect(arrived).toHaveLength(1);
    expect(parseNotice(arrived[0]!.headers[CHANNEL_HEADERS.batch])).toEqual({
      seq: 1,
      attempt: 0,
    });
  });
});
