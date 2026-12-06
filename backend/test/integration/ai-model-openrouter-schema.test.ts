import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { aiModel, aiModelTenantAccess, aiPricingSetting, tenant } = schema;

/** Migração dos modelos internos via OpenRouter (spec openrouter-models, design D1, D2 e D6). */
describe('schema dos modelos internos (OpenRouter)', () => {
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

  const internalModel = (openrouterModelId: string) => ({
    code: openrouterModelId,
    displayName: 'Modelo interno',
    creditsPerResponse: 1,
    provider: 'openrouter' as const,
    openrouterModelId,
    pricePromptUsd: '0.0000004',
    priceCompletionUsd: '0.0000016',
    priceSnapshotAt: new Date(),
  });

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

  it('mantém os modelos do GPTMaker como estão, sem restrição nem preço gravado', async () => {
    const [model] = await db
      .insert(aiModel)
      .values({ code: `GPT_${unique()}`, displayName: 'Modelo', creditsPerResponse: 2 })
      .returning();
    expect(model).toMatchObject({
      provider: 'gptmaker',
      openrouterModelId: null,
      restrictToTenants: false,
      pricePromptUsd: null,
      priceCompletionUsd: null,
      priceSnapshotAt: null,
    });
  });

  it('guarda o preço por token sem perder precisão', async () => {
    const [model] = await db
      .insert(aiModel)
      .values(internalModel(`openai/precisao-${unique()}`))
      .returning();
    expect(Number(model!.pricePromptUsd)).toBe(0.0000004);
    expect(Number(model!.priceCompletionUsd)).toBe(0.0000016);
  });

  it('exige id do OpenRouter e foto de preço completa para modelo interno', async () => {
    const base = internalModel(`openai/incompleto-${unique()}`);
    await expect(db.insert(aiModel).values({ ...base, openrouterModelId: null })).rejects.toThrow();
    await expect(db.insert(aiModel).values({ ...base, pricePromptUsd: null })).rejects.toThrow();
    await expect(
      db.insert(aiModel).values({ ...base, priceCompletionUsd: null }),
    ).rejects.toThrow();
    await expect(db.insert(aiModel).values({ ...base, priceSnapshotAt: null })).rejects.toThrow();
  });

  it('recusa preço negativo', async () => {
    await expect(
      db
        .insert(aiModel)
        .values({ ...internalModel(`openai/negativo-${unique()}`), pricePromptUsd: '-0.1' }),
    ).rejects.toThrow();
  });

  it('não repete o modelo do OpenRouter entre os não removidos, mas permite recadastrar', async () => {
    const id = `openai/duplicado-${unique()}`;
    const [first] = await db.insert(aiModel).values(internalModel(id)).returning();
    // Mesmo id do OpenRouter com outro `code`: a unicidade do `openrouter_model_id` é que barra.
    await expect(
      db.insert(aiModel).values({ ...internalModel(id), code: `${id}-outro` }),
    ).rejects.toThrow();

    await db.update(aiModel).set({ deletedAt: new Date() }).where(eq(aiModel.id, first!.id));
    await db.insert(aiModel).values(internalModel(id));
  });

  it('não repete o portal na lista de liberação do modelo', async () => {
    const [model] = await db
      .insert(aiModel)
      .values(internalModel(`openai/acesso-${unique()}`))
      .returning();
    const owner = await createTenant();
    const access = { modelId: model!.id, tenantId: owner.id, createdBy: 'operator:test' };
    await db.insert(aiModelTenantAccess).values(access);
    await expect(db.insert(aiModelTenantAccess).values(access)).rejects.toThrow();
  });

  it('a linha de parâmetros de preço é única e nasce com os valores de partida', async () => {
    const [row] = await db.insert(aiPricingSetting).values({}).onConflictDoNothing().returning();
    const [current] = row ? [row] : await db.select().from(aiPricingSetting);
    expect(current).toMatchObject({
      id: true,
      creditValueBrl: '0.078800',
      avgInputTokens: 3000,
      avgOutputTokens: 500,
    });
    await expect(db.insert(aiPricingSetting).values({ id: false })).rejects.toThrow();
  });

  it('recusa parâmetro de preço inválido', async () => {
    await db.insert(aiPricingSetting).values({}).onConflictDoNothing();
    await expect(
      db.update(aiPricingSetting).set({ usdBrl: '0' }).where(eq(aiPricingSetting.id, true)),
    ).rejects.toThrow();
    await expect(
      db.update(aiPricingSetting).set({ marginPct: '-1' }).where(eq(aiPricingSetting.id, true)),
    ).rejects.toThrow();
  });
});
