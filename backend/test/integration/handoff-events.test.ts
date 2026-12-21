import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HandoffEvents } from '../../src/modules/channel/handoff-events';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, handoffEvent, tenant } = schema;

describe('registro de transferências (HandoffEvents)', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let events: HandoffEvents;
  let tenantId: string;
  let agentId: string;

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    events = new HandoffEvents(db as never);

    const code = randomBytes(4).toString('hex');
    const [t] = await db
      .insert(tenant)
      .values({
        installationId: '9900',
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
      })
      .returning();
    const [model] = await db
      .insert(aiModel)
      .values({
        code: `M_${code}`,
        displayName: 'Modelo',
        creditsPerResponse: 1,
        provider: 'gptmaker',
      })
      .returning();
    const [a] = await db
      .insert(agent)
      .values({
        tenantId: t!.id,
        gptmakerAgentId: `gm-${code}`,
        name: 'Bruna',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId: model!.id,
        webhookTokenHash: code,
      })
      .returning();
    tenantId = t!.id;
    agentId = a!.id;
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  it('o mesmo (tenant, diálogo, ref) grava uma linha; outro ref grava outra', async () => {
    const base = { tenantId, agentId, dialogId: 'chat1', reason: 'INTENTION' as const };
    await events.record({ ...base, ref: 'msg:1' });
    await events.record({ ...base, ref: 'msg:1' });
    const rows = () => db.select().from(handoffEvent).where(eq(handoffEvent.tenantId, tenantId));
    expect(await rows()).toHaveLength(1);

    await events.record({ ...base, ref: 'msg:2' });
    expect(await rows()).toHaveLength(2);
  });
});
