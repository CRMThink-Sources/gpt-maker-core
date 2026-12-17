import { randomBytes, randomUUID } from 'node:crypto';
import type { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import { eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import Redis from 'ioredis';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../src/config/env';
import { BalanceReader } from '../../src/modules/billing/balance.reader';
import { HandoffNoteUsage } from '../../src/modules/billing/handoff-note-usage';
import type { BitrixClient } from '../../src/modules/bitrix/bitrix.client';
import { HandoffNoteConsumer } from '../../src/modules/channel/handoff-note.consumer';
import type { HandoffNotePublisher } from '../../src/modules/channel/handoff-note.publisher';
import { type HandoffNoteJob, HandoffNotes } from '../../src/modules/channel/handoff-notes';
import { HumanAttendance } from '../../src/modules/channel/human-attendance';
import { HumanHandoff } from '../../src/modules/channel/human-handoff';
import { ConversationHistoryRepository } from '../../src/modules/engine/conversation-history.repository';
import { ConversationHistoryService } from '../../src/modules/engine/conversation-history.service';
import { HandoffSummarizer } from '../../src/modules/engine/handoff-summary';
import type { GptMakerClient } from '../../src/modules/gptmaker/gptmaker.client';
import type { OpenRouterChatClient } from '../../src/modules/models/openrouter/openrouter-chat.client';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, engineUsage, tenant } = schema;
const MODEL = 'anthropic/claude-haiku-5.5';

// Nota de resumo na transferência (spec agent-handoff-note).
describe('nota na transferência', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let redis: Redis;

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).start(),
      new RedisContainer('redis:7-alpine').start(),
    ]);
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    redis = new Redis(redisContainer.getConnectionUrl());
  });

  afterAll(async () => {
    await redis?.quit();
    await pool?.end();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  it('uma transferência gera uma nota, com o custo registrado e sem repetir', async () => {
    const code = randomBytes(3).toString('hex');
    const [owner] = await db
      .insert(tenant)
      .values({ installationId: '88', memberId: code, domain: `${code}.b24.com`, tenantCode: code })
      .returning();
    const [model] = await db
      .insert(aiModel)
      .values({
        code: 'or-haiku',
        displayName: 'Haiku',
        creditsPerResponse: 1,
        provider: 'openrouter',
        openrouterModelId: MODEL,
        pricePromptUsd: '0.0000001',
        priceCompletionUsd: '0.0000005',
        priceSnapshotAt: new Date(),
      })
      .returning();
    const [created] = await db
      .insert(agent)
      .values({
        tenantId: owner!.id,
        name: 'Ana',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId: model!.id,
        webhookTokenHash: randomUUID(),
      })
      .returning();
    const tenantId = owner!.id;
    const agentId = created!.id;

    const history = new ConversationHistoryService(new ConversationHistoryRepository(db));
    await history.append(tenantId, agentId, `${tenantId}:chat7`, [
      { role: 'USER', content: 'quero trocar de plano' },
      { role: 'ASSISTANT', content: 'vou chamar alguém' },
    ]);

    const env = { HANDOFF_NOTE_ENABLED: true, HANDOFF_NOTE_MODEL: MODEL } as Env;
    const jobs: HandoffNoteJob[] = [];
    const amqp = {
      publish: async (_exchange: string, _queue: string, job: HandoffNoteJob) => {
        jobs.push(job);
      },
    } as unknown as AmqpConnection;
    const handoff = new HumanHandoff(
      new HumanAttendance(db, redis),
      { call: vi.fn() } as unknown as BitrixClient,
      {} as GptMakerClient,
      db,
      new HandoffNotes(env, db, amqp),
    );
    const publish = vi.fn().mockResolvedValue(true);
    // Saldo em cache: o resumo só chama o modelo com créditos.
    vi.spyOn(BalanceReader.prototype, 'total').mockResolvedValue(10);
    const consumer = new HandoffNoteConsumer(
      env,
      db,
      redis,
      new HandoffSummarizer(history, {
        complete: async () => ({
          content: JSON.stringify({ wants: 'trocar de plano', done: '-', pending: '-' }),
          usage: { promptTokens: 100, completionTokens: 20, reportedCostUsd: 0.00002 },
        }),
      } as unknown as OpenRouterChatClient),
      new BalanceReader(db, redis),
      new HandoffNoteUsage(db),
      { publish } as unknown as HandoffNotePublisher,
    );

    await handoff.start({
      tenantId,
      agentId,
      dialogId: 'chat7',
      note: { reason: 'INTENTION', id: 'msg:1' },
    });
    expect(jobs).toHaveLength(1);
    await consumer.onMessage(jobs[0]);
    await consumer.onMessage(jobs[0]);

    expect(publish).toHaveBeenCalledOnce();
    expect(publish.mock.calls[0]![1]).toContain('Quer: trocar de plano');
    const usage = await db.select().from(engineUsage).where(eq(engineUsage.tenantId, tenantId));
    expect(usage).toMatchObject([{ source: 'handoff_note', promptTokens: 100 }]);
  });
});
