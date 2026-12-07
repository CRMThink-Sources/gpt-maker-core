import { randomBytes, randomUUID } from 'node:crypto';
import { Nack } from '@golevelup/nestjs-rabbitmq';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import { eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import Redis from 'ioredis';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CreditAlerts } from '../../src/modules/billing/credit-alerts';
import { engineMarginLossTotal } from '../../src/modules/billing/engine-usage';
import { LedgerService } from '../../src/modules/billing/ledger.service';
import {
  UsageDebitConsumer,
  type UsageResponseEvent,
} from '../../src/modules/billing/usage-debit.consumer';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, aiPricingSetting, creditLedger, engineUsage, tenant } = schema;

/** Alertas de crédito têm teste próprio (credit-alerts). */
const noAlerts = { afterDebit: async () => null } as unknown as CreditAlerts;

// Débito por resposta entregue (spec credit-billing).
describe('débito das respostas', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let ledger: LedgerService;
  let consumer: UsageDebitConsumer;
  let tenantId: string;
  let agentId: string;

  const event = (overrides: Partial<UsageResponseEvent> = {}): UsageResponseEvent => ({
    messageId: `${tenantId}:456:${Math.floor(Math.random() * 1_000_000)}`,
    tenantId,
    agentId,
    dialogId: 'chat9498',
    modelCode: 'GPT_5_MINI',
    replyMessageId: 5001,
    respondedAt: new Date().toISOString(),
    ...overrides,
  });
  const debitsOf = (messageId: string) =>
    db.select().from(creditLedger).where(eq(creditLedger.refId, messageId));

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).start(),
      new RedisContainer('redis:7-alpine').start(),
    ]);
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    const redis = new Redis(redisContainer.getConnectionUrl());
    ledger = new LedgerService(db, redis);
    consumer = new UsageDebitConsumer(ledger, noAlerts, db);
    await db.insert(aiModel).values([
      { code: 'GPT_5_MINI', displayName: 'GPT-5 Mini', creditsPerResponse: 2 },
      { code: 'CLAUDE_4_5_HAIKU', displayName: 'Haiku', creditsPerResponse: 4 },
    ]);
  });

  beforeEach(async () => {
    const code = randomBytes(4).toString('hex');
    const [owner] = await db
      .insert(tenant)
      .values({ installationId: code, memberId: code, domain: `${code}.b24.com`, tenantCode: code })
      .returning();
    tenantId = owner!.id;
    const [model] = await db.select().from(aiModel).where(eq(aiModel.code, 'GPT_5_MINI'));
    const [row] = await db
      .insert(agent)
      .values({
        tenantId,
        gptmakerAgentId: `gm-${randomUUID()}`,
        name: 'Ana',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId: model!.id,
        webhookTokenHash: randomUUID(),
      })
      .returning();
    agentId = row!.id;
    await ledger.credit({
      tenantId,
      key: `seed:${tenantId}`,
      createdBy: 'teste',
      wallet: 'PLAN',
      type: 'GRANT',
      amount: 100,
    });
  });

  afterAll(async () => {
    await pool?.end();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  it('debita o custo vigente do modelo, guardando modelo, custo, agente e mensagem', async () => {
    const response = event();
    await expect(consumer.debit(response)).resolves.toBe('debited');
    expect(await debitsOf(response.messageId)).toMatchObject([
      {
        tenantId,
        wallet: 'PLAN',
        type: 'DEBIT',
        amount: -2,
        modelCode: 'GPT_5_MINI',
        unitCost: 2,
        agentId,
        refType: 'message',
        createdBy: 'system:usage',
      },
    ]);
    expect((await ledger.balance(tenantId)).total).toBe(98);
  });

  it('resposta de teste do agente: mesmo custo, lançamento identificado e idempotente', async () => {
    const response = event({
      messageId: `test:conv-1:${Math.floor(Math.random() * 1_000_000)}`,
      dialogId: 't-0a1b2c3d4e',
      replyMessageId: null,
      source: 'test',
    });
    await expect(consumer.debit(response)).resolves.toBe('debited');
    await expect(consumer.debit(response)).resolves.toBe('duplicate');
    expect(await debitsOf(response.messageId)).toMatchObject([
      { type: 'DEBIT', amount: -2, refType: 'test_message', agentId },
    ]);
  });

  it('reprocessar a mesma mensagem não debita de novo', async () => {
    const response = event({ modelCode: 'CLAUDE_4_5_HAIKU' });
    await consumer.debit(response);
    await expect(consumer.debit(response)).resolves.toBe('duplicate');
    expect(await debitsOf(response.messageId)).toHaveLength(1);
    expect((await ledger.balance(tenantId)).total).toBe(96);
  });

  it('usa o custo do momento do processamento', async () => {
    await db.update(aiModel).set({ creditsPerResponse: 3 }).where(eq(aiModel.code, 'GPT_5_MINI'));
    try {
      const response = event();
      await consumer.debit(response);
      expect(await debitsOf(response.messageId)).toMatchObject([{ amount: -3, unitCost: 3 }]);
    } finally {
      await db.update(aiModel).set({ creditsPerResponse: 2 }).where(eq(aiModel.code, 'GPT_5_MINI'));
    }
  });

  it('modelo removido depois da resposta: usa o custo do removido', async () => {
    await db.insert(aiModel).values({
      code: 'GEMINI_OLD',
      displayName: 'Antigo',
      creditsPerResponse: 7,
      deletedAt: new Date(),
    });
    const response = event({ modelCode: 'GEMINI_OLD' });
    await consumer.debit(response);
    expect(await debitsOf(response.messageId)).toMatchObject([{ amount: -7 }]);
  });

  it('modelo fora do catálogo: sem débito', async () => {
    const response = event({ modelCode: 'NAO_EXISTE' });
    await expect(consumer.debit(response)).resolves.toBe('unknown-model');
    expect(await debitsOf(response.messageId)).toEqual([]);
  });

  it('evento fora do formato é descartado; falha no ledger volta para a fila', async () => {
    const dropped = await consumer.onMessage({ modelCode: 'x' } as UsageResponseEvent);
    expect(dropped).toBeInstanceOf(Nack);
    expect((dropped as Nack).requeue).toBe(false);

    const failing = new UsageDebitConsumer(
      {
        debit: async () => {
          throw new Error('banco fora');
        },
      } as unknown as LedgerService,
      noAlerts,
      db,
    );
    const requeued = await failing.onMessage(event());
    expect((requeued as Nack).requeue).toBe(true);
  });
  describe('uso medido do motor interno', () => {
    const MODEL = 'openai/interno-uso';
    const usageOfRows = (messageId: string) =>
      db.select().from(engineUsage).where(eq(engineUsage.messageId, messageId));
    const lossCount = async (model: string) =>
      (await engineMarginLossTotal.get()).values.find((v) => v.labels.model === model)?.value ?? 0;

    beforeAll(async () => {
      await db.insert(aiModel).values({
        code: MODEL,
        displayName: 'Interno',
        creditsPerResponse: 2,
        provider: 'openrouter',
        openrouterModelId: MODEL,
        pricePromptUsd: '0.0000004',
        priceCompletionUsd: '0.0000016',
        priceSnapshotAt: new Date(),
      });
      await db.insert(aiPricingSetting).values({}).onConflictDoNothing();
      await db.update(aiPricingSetting).set({ creditValueBrl: '0.1', usdBrl: '5' });
    });

    const internal = (tokens: { p: number; c: number }, over: Partial<UsageResponseEvent> = {}) =>
      event({
        modelCode: MODEL,
        usage: { engine: 'internal', promptTokens: tokens.p, completionTokens: tokens.c },
        ...over,
      });

    it('grava engine_usage com tokens e custo estimado pelo preço do modelo', async () => {
      const response = internal({ p: 1000, c: 200 });
      await consumer.debit(response);

      const [row] = await usageOfRows(response.messageId);
      expect(row).toMatchObject({
        tenantId,
        agentId,
        promptTokens: 1000,
        completionTokens: 200,
        source: 'channel',
      });
      expect(Number(row!.estimatedCostUsd)).toBeCloseTo(0.00072, 10);
      expect(row!.reportedCostUsd).toBeNull();
    });

    it('soma o custo do embedding da busca de conhecimento ao custo estimado e o guarda à parte', async () => {
      const response = internal(
        { p: 1000, c: 200 },
        {
          usage: {
            engine: 'internal',
            promptTokens: 1000,
            completionTokens: 200,
            embeddingTokens: 25,
            embeddingCostUsd: 0.0000005,
          },
        },
      );
      await consumer.debit(response);

      const [row] = await usageOfRows(response.messageId);
      expect(row!.embeddingTokens).toBe(25);
      expect(Number(row!.embeddingCostUsd)).toBeCloseTo(0.0000005, 12);
      // 1000×0,0000004 + 200×0,0000016 + 0,0000005
      expect(Number(row!.estimatedCostUsd)).toBeCloseTo(0.0007205, 10);
    });

    it('resposta sem busca grava embedding zerado', async () => {
      const response = internal({ p: 100, c: 50 });
      await consumer.debit(response);
      const [row] = await usageOfRows(response.messageId);
      expect(row!.embeddingTokens).toBe(0);
      expect(Number(row!.embeddingCostUsd)).toBe(0);
    });

    it('tokens muito diferentes debitam o mesmo número de créditos', async () => {
      const small = internal({ p: 10, c: 5 });
      const large = internal({ p: 90_000, c: 4000 });
      await consumer.debit(small);
      await consumer.debit(large);

      expect((await debitsOf(small.messageId))[0]!.amount).toBe(-2);
      expect((await debitsOf(large.messageId))[0]!.amount).toBe(-2);
    });

    it('reentrega não duplica a linha de uso nem o débito', async () => {
      const response = internal({ p: 100, c: 50 });
      await expect(consumer.debit(response)).resolves.toBe('debited');
      await expect(consumer.debit(response)).resolves.toBe('duplicate');

      expect(await usageOfRows(response.messageId)).toHaveLength(1);
      expect(await debitsOf(response.messageId)).toHaveLength(1);
    });

    it('débito já feito e uso ausente: a reentrega completa o uso', async () => {
      const response = internal({ p: 100, c: 50 });
      await consumer.debit({ ...response, usage: undefined });
      expect(await usageOfRows(response.messageId)).toHaveLength(0);

      await consumer.debit(response);
      expect(await usageOfRows(response.messageId)).toHaveLength(1);
    });

    it('resposta do GPTMaker (sem usage) não grava engine_usage', async () => {
      const response = event();
      await consumer.debit(response);
      expect(await usageOfRows(response.messageId)).toEqual([]);
    });

    it('resposta de teste guarda a origem test', async () => {
      const response = internal({ p: 10, c: 10 }, { source: 'test' });
      await consumer.debit(response);
      expect((await usageOfRows(response.messageId))[0]!.source).toBe('test');
    });

    it('custo acima do valor dos créditos incrementa a métrica de margem uma única vez', async () => {
      const before = await lossCount(MODEL);
      // 2 créditos × R$ 0,10 = R$ 0,20. 500k tokens de saída ≈ US$ 0,80 ≈ R$ 4: prejuízo.
      const loss = internal({ p: 0, c: 500_000 });
      await consumer.debit(loss);
      await consumer.debit(loss);
      expect(await lossCount(MODEL)).toBe(before + 1);

      const cheap = internal({ p: 100, c: 100 });
      await consumer.debit(cheap);
      expect(await lossCount(MODEL)).toBe(before + 1);
    });
  });
});
