import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq, sql } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { ChatsRepository } from '../../src/modules/chats/chats.repository';
import { ResponseAnalysisRepository } from '../../src/modules/response-analysis/response-analysis.repository';
import type { Database } from '../../src/shared/database/database.module';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, conversationMessage, responseAnalysis, tenant } = schema;

/** Análise por IA da resposta (spec agent-response-analysis): cifra, restrição única e cascata. */
describe('análise da resposta do agente', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let repository: ResponseAnalysisRepository;
  let modelId: string;

  const unique = () => randomBytes(4).toString('hex');

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    repository = new ResponseAnalysisRepository(db as unknown as Database);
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

  async function newReply() {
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
        name: 'Nina',
        type: 'SALE',
        communicationType: 'NORMAL',
        modelId,
        webhookTokenHash: unique(),
      })
      .returning();
    const [message] = await db
      .insert(conversationMessage)
      .values({
        tenantId: t!.id,
        agentId: a!.id,
        dialogKey: `${t!.id}:chat1`,
        role: 'ASSISTANT',
        content: 'Olá!',
      })
      .returning();
    return { tenantId: t!.id, agentId: a!.id, messageId: message!.id };
  }

  const entry = (o: Awaited<ReturnType<typeof newReply>>, requestHash: string) => ({
    tenantId: o.tenantId,
    agentId: o.agentId,
    assistantMessageId: o.messageId,
    requestHash,
    expectation: 'devia consultar o CRM',
    result: JSON.stringify({ verdict: 'OK', summary: 'segredo do cliente', findings: [] }),
    model: 'x/y',
    promptTokens: 10,
    completionTokens: 5,
    creditsCharged: 5,
  });

  it('grava e lê pela resposta e pela expectativa', async () => {
    const o = await newReply();
    const saved = await repository.insert(entry(o, 'h1'));

    expect(saved).toMatchObject({ expectation: 'devia consultar o CRM', creditsCharged: 5 });
    expect(await repository.find(o.tenantId, o.agentId, o.messageId, 'h1')).toMatchObject({
      id: saved!.id,
    });
    expect(await repository.find(o.tenantId, o.agentId, o.messageId, 'outro')).toBeNull();
    expect(await repository.list(o.tenantId, o.agentId, o.messageId)).toHaveLength(1);
  });

  it('no banco a expectativa e o resultado estão cifrados', async () => {
    const o = await newReply();
    await repository.insert(entry(o, 'h1'));

    const [row] = await db
      .select({ expectation: sql`expectation`, result: sql`result` })
      .from(responseAnalysis)
      .where(eq(responseAnalysis.tenantId, o.tenantId));

    expect(JSON.stringify(row)).not.toContain('segredo do cliente');
    expect(JSON.stringify(row)).not.toContain('consultar o CRM');
    expect(String(row!.result)).toMatch(/^v1:/);
  });

  it('mesma resposta e mesma expectativa: a restrição única deixa só a primeira', async () => {
    const o = await newReply();
    const results = await Promise.all([
      repository.insert(entry(o, 'h1')),
      repository.insert(entry(o, 'h1')),
      repository.insert(entry(o, 'h1')),
    ]);

    expect(results.filter((row) => row !== null)).toHaveLength(1);
    expect(await repository.list(o.tenantId, o.agentId, o.messageId)).toHaveLength(1);
  });

  it('outra expectativa é outra análise da mesma resposta', async () => {
    const o = await newReply();
    await repository.insert(entry(o, 'h1'));
    await repository.insert(entry(o, 'h2'));
    expect(await repository.list(o.tenantId, o.agentId, o.messageId)).toHaveLength(2);
  });

  it('leitura de outro tenant ou agente não acha nada', async () => {
    const a = await newReply();
    const b = await newReply();
    await repository.insert(entry(a, 'h1'));

    expect(await repository.find(b.tenantId, a.agentId, a.messageId, 'h1')).toBeNull();
    expect(await repository.find(a.tenantId, b.agentId, a.messageId, 'h1')).toBeNull();
    expect(await repository.list(b.tenantId, b.agentId, a.messageId)).toEqual([]);
  });

  it('apagar a mensagem do agente apaga as análises (retenção do histórico)', async () => {
    const o = await newReply();
    await repository.insert(entry(o, 'h1'));

    await db.delete(conversationMessage).where(eq(conversationMessage.id, o.messageId));

    expect(await repository.list(o.tenantId, o.agentId, o.messageId)).toEqual([]);
  });

  it('remove a análise do tenant (débito que falhou)', async () => {
    const o = await newReply();
    const saved = await repository.insert(entry(o, 'h1'));
    await repository.remove(o.tenantId, saved!.id);
    expect(await repository.list(o.tenantId, o.agentId, o.messageId)).toEqual([]);
  });

  it('a leitura da resposta com a conversa: só do tenant, em ordem, sem a própria resposta', async () => {
    const chats = new ChatsRepository(db as unknown as Database);
    const o = await newReply();
    const dialogKey = `${o.tenantId}:chat1`;
    const other = await newReply();
    // Mensagens anteriores à resposta (inseridas depois, com datas explícitas).
    const base = Date.now() - 60_000;
    const make = (role: 'USER' | 'ASSISTANT', content: string, at: number) =>
      db.insert(conversationMessage).values({
        tenantId: o.tenantId,
        agentId: o.agentId,
        dialogKey,
        role,
        content,
        createdAt: new Date(base + at),
      });
    await make('USER', 'primeira', 1000);
    await make('ASSISTANT', 'segunda', 2000);
    await make('USER', 'terceira', 3000);
    await db
      .update(conversationMessage)
      .set({ createdAt: new Date(base + 4000) })
      .where(eq(conversationMessage.id, o.messageId));

    const found = await chats.replyWithContext(o.tenantId, o.agentId, dialogKey, o.messageId, 2);

    expect(found?.reply.content).toBe('Olá!');
    expect(found?.before.map((m) => m.content)).toEqual(['segunda', 'terceira']);
    // Outro tenant ou agente não enxerga a resposta.
    expect(
      await chats.replyWithContext(other.tenantId, other.agentId, dialogKey, o.messageId, 2),
    ).toBeNull();
    expect(
      await chats.replyWithContext(o.tenantId, other.agentId, dialogKey, o.messageId, 2),
    ).toBeNull();
    // Mensagem do cliente não é resposta do agente.
    const rows = await db
      .select({ id: conversationMessage.id, content: conversationMessage.content })
      .from(conversationMessage)
      .where(eq(conversationMessage.tenantId, o.tenantId));
    const user = rows.find((row) => row.content === 'primeira');
    expect(await chats.replyWithContext(o.tenantId, o.agentId, dialogKey, user!.id, 2)).toBeNull();
  });
});
