import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq, sql } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, conversationMessage, engineUsage, tenant } = schema;

/** Migração do núcleo do motor (spec internal-engine, design D3, D9 e D10). */
describe('schema do núcleo do motor', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
  });

  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  const unique = () => randomBytes(4).toString('hex');

  async function createModel() {
    const [model] = await db
      .insert(aiModel)
      .values({ code: `M_${unique()}`, displayName: 'Modelo', creditsPerResponse: 1 })
      .returning();
    return model!;
  }

  async function createTenant() {
    const code = unique();
    const [row] = await db
      .insert(tenant)
      .values({
        installationId: code,
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
      })
      .returning();
    return row!;
  }

  async function createAgent(tenantId: string, modelId: string, gptmakerAgentId: string | null) {
    const [row] = await db
      .insert(agent)
      .values({
        tenantId,
        gptmakerAgentId,
        name: `Agente ${unique()}`,
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId,
        webhookTokenHash: unique(),
      })
      .returning();
    return row!;
  }

  it('aceita agente sem id do GPTMaker e mantém a unicidade entre os preenchidos', async () => {
    const owner = await createTenant();
    const model = await createModel();
    const external = `gm-${unique()}`;

    await createAgent(owner.id, model.id, null);
    await createAgent(owner.id, model.id, null);
    await createAgent(owner.id, model.id, external);
    await expect(createAgent(owner.id, model.id, external)).rejects.toThrow();
  });

  it('guarda o histórico cifrado e devolve o texto em claro', async () => {
    const owner = await createTenant();
    const model = await createModel();
    const bot = await createAgent(owner.id, model.id, null);
    await db.insert(conversationMessage).values({
      tenantId: owner.id,
      agentId: bot.id,
      dialogKey: `${owner.id}:chat1`,
      role: 'USER',
      content: 'Meu CPF é 123.456.789-00',
    });

    const [raw] = (
      await pool.query<{ content: string }>(
        'select content from conversation_message where tenant_id = $1',
        [owner.id],
      )
    ).rows;
    expect(raw!.content).not.toContain('123.456.789-00');
    const [row] = await db
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.tenantId, owner.id));
    expect(row!.content).toBe('Meu CPF é 123.456.789-00');
  });

  it('recusa papel desconhecido no histórico', async () => {
    const owner = await createTenant();
    const model = await createModel();
    const bot = await createAgent(owner.id, model.id, null);
    await expect(
      db.execute(
        sql`insert into conversation_message (tenant_id, agent_id, dialog_key, role, content)
            values (${owner.id}, ${bot.id}, 'k', 'ROBOT', 'x')`,
      ),
    ).rejects.toThrow();
  });

  it('registra o uso de uma mensagem uma única vez', async () => {
    const owner = await createTenant();
    const model = await createModel();
    const bot = await createAgent(owner.id, model.id, null);
    const usage = {
      tenantId: owner.id,
      agentId: bot.id,
      modelId: model.id,
      messageId: `msg:${unique()}`,
      promptTokens: 3000,
      completionTokens: 500,
      estimatedCostUsd: '0.002000000000',
    };
    await db.insert(engineUsage).values(usage);
    await expect(db.insert(engineUsage).values(usage)).rejects.toThrow();
  });
});
