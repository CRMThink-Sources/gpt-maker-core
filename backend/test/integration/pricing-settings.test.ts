import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PricingSettingsService } from '../../src/modules/models/pricing-settings.service';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { aiModel } = schema;

/** Parâmetros da sugestão de créditos (spec openrouter-models, design D6). */
describe('parâmetros de preço', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let service: PricingSettingsService;

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    service = new PricingSettingsService(db as never);
  });

  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  const valid = {
    creditValueBrl: 0.0788,
    usdBrl: 5.8,
    marginPct: 150,
    avgInputTokens: 4000,
    avgOutputTokens: 600,
  };

  it('na primeira leitura cria a linha com os valores de partida e sem autor', async () => {
    const view = await service.get();
    expect(view).toMatchObject({
      creditValueBrl: 0.0788,
      usdBrl: 5.5,
      marginPct: 100,
      avgInputTokens: 3000,
      avgOutputTokens: 500,
      updatedBy: null,
    });
  });

  it('leituras simultâneas não duplicam a linha', async () => {
    await Promise.all([service.get(), service.get(), service.get()]);
    const rows = await db.select().from(schema.aiPricingSetting);
    expect(rows).toHaveLength(1);
  });

  it('altera os parâmetros e registra quem alterou e quando', async () => {
    const before = await service.get();
    const view = await service.update(valid, 'operator:ana');

    expect(view).toMatchObject({ ...valid, updatedBy: 'operator:ana' });
    expect(new Date(view.updatedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(before.updatedAt).getTime(),
    );
    expect(await service.values()).toEqual(valid);
  });

  it('aceita margem zero', async () => {
    const view = await service.update({ ...valid, marginPct: 0 }, 'operator:ana');
    expect(view.marginPct).toBe(0);
  });

  it.each([
    ['câmbio zero', { usdBrl: 0 }],
    ['margem negativa', { marginPct: -1 }],
    ['valor do crédito zero', { creditValueBrl: 0 }],
    ['tokens médios fracionados', { avgInputTokens: 10.5 }],
  ])('recusa %s e mantém os valores anteriores', async (_nome, override) => {
    await service.update(valid, 'operator:ana');
    const error = await service
      .update({ ...valid, ...override }, 'operator:bruno')
      .catch((e: unknown) => e);

    expect(error).toMatchObject({ code: 'PRICING_SETTINGS_INVALID' });
    expect(await service.get()).toMatchObject({ ...valid, updatedBy: 'operator:ana' });
  });

  it('alterar os parâmetros não muda o custo de modelos já cadastrados', async () => {
    const [model] = await db
      .insert(aiModel)
      .values({
        code: `GPT_${randomBytes(3).toString('hex')}`,
        displayName: 'M',
        creditsPerResponse: 7,
      })
      .returning();

    await service.update({ ...valid, marginPct: 900 }, 'operator:ana');

    const [after] = await db.select().from(aiModel);
    expect(after?.id).toBeDefined();
    const same = (await db.select().from(aiModel)).find((m) => m.id === model!.id);
    expect(same?.creditsPerResponse).toBe(7);
  });
});
