import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq, sql } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConversationHistoryRepository } from '../../src/modules/engine/conversation-history.repository';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import type { Database } from '../../src/shared/database/database.module';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, conversationMessage, dialogState, engineResponseTrace, tenant } = schema;

/** Rastro por resposta (spec agent-response-trace, design D1): vida em cascata e cifra em repouso. */
describe('tabela do rastro da resposta', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let modelId: string;

  const unique = () => randomBytes(4).toString('hex');

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    const [model] = await db
      .insert(aiModel)
      .values({ code: `M_${unique()}`, displayName: 'Modelo', creditsPerResponse: 1 })
      .returning();
    modelId = model!.id;
  });

  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  async function newAgent() {
    const code = unique();
    const [t] = await db
      .insert(tenant)
      .values({
        installationId: code,
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
      })
      .returning();
    const [a] = await db
      .insert(agent)
      .values({
        tenantId: t!.id,
        gptmakerAgentId: null,
        name: 'Bruna',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId,
        webhookTokenHash: unique(),
      })
      .returning();
    return { tenantId: t!.id, agentId: a!.id };
  }

  async function answerWithTrace(
    ctx: { tenantId: string; agentId: string },
    createdAt: Date,
    secret = 'CPF 123.456.789-00',
  ) {
    const dialogKey = `${ctx.tenantId}:chat1`;
    const [message] = await db
      .insert(conversationMessage)
      .values({ ...ctx, dialogKey, role: 'ASSISTANT', content: 'resposta', createdAt })
      .returning();
    await db.insert(engineResponseTrace).values({
      ...ctx,
      dialogKey,
      assistantMessageId: message!.id,
      messageId: `msg-${unique()}`,
      knowledge: JSON.stringify([{ content: secret }]),
      tools: JSON.stringify([{ args: secret }]),
    });
    return message!;
  }

  it('apagar a mensagem do assistente apaga o rastro junto', async () => {
    const ctx = await newAgent();
    const message = await answerWithTrace(ctx, new Date());
    await db.delete(conversationMessage).where(eq(conversationMessage.id, message.id));

    const left = await db
      .select()
      .from(engineResponseTrace)
      .where(eq(engineResponseTrace.assistantMessageId, message.id));
    expect(left).toEqual([]);
  });

  it('a retenção do histórico leva o rastro das mensagens vencidas e poupa o das recentes', async () => {
    const ctx = await newAgent();
    const old = await answerWithTrace(ctx, new Date('2026-01-01T00:00:00Z'));
    const recent = await answerWithTrace(ctx, new Date('2026-12-01T00:00:00Z'));

    const repository = new ConversationHistoryRepository(db as unknown as Database);
    await repository.deleteOlderThan(new Date('2026-06-01T00:00:00Z'), 100);

    const rows = await db
      .select({ id: engineResponseTrace.assistantMessageId })
      .from(engineResponseTrace)
      .where(eq(engineResponseTrace.tenantId, ctx.tenantId));
    expect(rows.map((r) => r.id)).toEqual([recent.id]);
    expect(rows.map((r) => r.id)).not.toContain(old.id);
  });

  it('só existe um rastro por mensagem do assistente', async () => {
    const ctx = await newAgent();
    const message = await answerWithTrace(ctx, new Date());
    await expect(
      db.insert(engineResponseTrace).values({
        ...ctx,
        dialogKey: `${ctx.tenantId}:chat1`,
        assistantMessageId: message.id,
        messageId: 'outra',
        knowledge: '[]',
        tools: '[]',
      }),
    ).rejects.toThrow();
  });

  it('trechos, argumentos e retornos ficam cifrados no banco', async () => {
    const ctx = await newAgent();
    const message = await answerWithTrace(ctx, new Date(), 'telefone 11 99999-0000');

    const raw = await db.execute(
      sql`select knowledge, tools from engine_response_trace where assistant_message_id = ${message.id}`,
    );
    const stored = raw.rows[0] as { knowledge: string; tools: string };
    for (const value of [stored.knowledge, stored.tools]) {
      expect(value.startsWith('v1:')).toBe(true);
      expect(value).not.toContain('telefone');
    }

    const [read] = await db
      .select({ knowledge: engineResponseTrace.knowledge })
      .from(engineResponseTrace)
      .where(eq(engineResponseTrace.assistantMessageId, message.id));
    expect(read!.knowledge).toContain('telefone 11 99999-0000');
  });

  it('o nome do contato em `dialog_state` fica cifrado e é opcional', async () => {
    const ctx = await newAgent();
    await db.insert(dialogState).values({ ...ctx, dialogId: 'chat9' });
    await db.insert(dialogState).values({ ...ctx, dialogId: 'chat10', contactName: 'Maria Souza' });

    const raw = await db.execute(
      sql`select dialog_id, contact_name from dialog_state where tenant_id = ${ctx.tenantId} order by dialog_id`,
    );
    const rows = raw.rows as { dialog_id: string; contact_name: string | null }[];
    expect(rows.find((r) => r.dialog_id === 'chat9')!.contact_name).toBeNull();
    const stored = rows.find((r) => r.dialog_id === 'chat10')!.contact_name!;
    expect(stored.startsWith('v1:')).toBe(true);
    expect(stored).not.toContain('Maria');
  });
});
