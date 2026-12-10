import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq, sql } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { CallPayloadRepository } from '../../src/modules/engine/call-payload.repository';
import type { CapturedCall } from '../../src/modules/engine/call-payload';
import type { Database } from '../../src/shared/database/database.module';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, engineCallPayload, tenant } = schema;

const call = (index: number, over: Partial<CapturedCall> = {}): CapturedCall => ({
  index,
  request: JSON.stringify({
    model: 'm',
    messages: [{ role: 'user', content: `pergunta ${index}` }],
  }),
  response: JSON.stringify({ content: `resposta ${index}` }),
  truncated: false,
  errorKind: null,
  ...over,
});

/** Conteúdo das chamadas ao modelo (spec engine-call-payload): cifra, isolamento e retenção. */
describe('conteúdo das chamadas ao modelo', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let repository: CallPayloadRepository;
  let modelId: string;

  const unique = () => randomBytes(4).toString('hex');

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    repository = new CallPayloadRepository(db as unknown as Database);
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
        name: 'Nina',
        type: 'SALE',
        communicationType: 'NORMAL',
        modelId,
        webhookTokenHash: unique(),
      })
      .returning();
    return { tenantId: t!.id, agentId: a!.id };
  }

  it('grava e lê a request e a response de cada posição', async () => {
    const o = await newAgent();
    await repository.saveAll(o.tenantId, o.agentId, 'm1', [call(0), call(1)]);

    const second = await repository.find(o.tenantId, o.agentId, 'm1', 1);

    expect(second).toEqual({
      truncated: false,
      errorKind: null,
      request: { model: 'm', messages: [{ role: 'user', content: 'pergunta 1' }] },
      response: { content: 'resposta 1' },
    });
    expect(await repository.find(o.tenantId, o.agentId, 'm1', 2)).toBeNull();
  });

  it('no banco o conteúdo está cifrado: o texto da conversa não aparece', async () => {
    const o = await newAgent();
    await repository.saveAll(o.tenantId, o.agentId, 'm2', [call(0)]);

    const [row] = await db
      .select({ request: sql`request`, response: sql`response` })
      .from(engineCallPayload)
      .where(eq(engineCallPayload.tenantId, o.tenantId));

    expect(JSON.stringify(row)).not.toContain('pergunta');
    expect(String(row!.request)).toMatch(/^v1:/);
  });

  it('chamada que falhou: request e tipo do erro, response nula', async () => {
    const o = await newAgent();
    await repository.saveAll(o.tenantId, o.agentId, 'm3', [
      call(0, { response: null, errorKind: 'TIMEOUT' }),
    ]);

    expect(await repository.find(o.tenantId, o.agentId, 'm3', 0)).toMatchObject({
      errorKind: 'TIMEOUT',
      response: null,
    });
  });

  it('nova tentativa da mesma mensagem sobrescreve a posição, sem duplicar', async () => {
    const o = await newAgent();
    await repository.saveAll(o.tenantId, o.agentId, 'm4', [
      call(0, { response: null, errorKind: 'UPSTREAM' }),
    ]);
    await repository.saveAll(o.tenantId, o.agentId, 'm4', [call(0)]);

    const rows = await db
      .select()
      .from(engineCallPayload)
      .where(eq(engineCallPayload.tenantId, o.tenantId));
    expect(rows).toHaveLength(1);
    expect((await repository.find(o.tenantId, o.agentId, 'm4', 0))?.errorKind).toBeNull();
  });

  it('isolamento: outro tenant ou agente não lê o conteúdo', async () => {
    const a = await newAgent();
    const b = await newAgent();
    await repository.saveAll(a.tenantId, a.agentId, 'm5', [call(0)]);

    expect(await repository.find(b.tenantId, b.agentId, 'm5', 0)).toBeNull();
    expect(await repository.find(a.tenantId, b.agentId, 'm5', 0)).toBeNull();
    expect(await repository.find(a.tenantId, a.agentId, 'm5', 0)).not.toBeNull();
  });

  it('retenção: apaga só o conteúdo vencido, em lote', async () => {
    const o = await newAgent();
    await repository.saveAll(o.tenantId, o.agentId, 'velha', [call(0)]);
    await repository.saveAll(o.tenantId, o.agentId, 'nova', [call(0)]);
    await db
      .update(engineCallPayload)
      .set({ createdAt: new Date(Date.now() - 8 * 86_400_000) })
      .where(eq(engineCallPayload.messageId, 'velha'));

    const deleted = await repository.deleteOlderThan(new Date(Date.now() - 7 * 86_400_000), 100);

    expect(deleted).toBeGreaterThanOrEqual(1);
    expect(await repository.find(o.tenantId, o.agentId, 'velha', 0)).toBeNull();
    expect(await repository.find(o.tenantId, o.agentId, 'nova', 0)).not.toBeNull();
  });
});
