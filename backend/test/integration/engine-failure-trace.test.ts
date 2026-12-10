import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TraceRoundView } from '@gptmaker/contracts';
import { EngineFailureRepository } from '../../src/modules/engine/engine-failure.repository';
import type { Database } from '../../src/shared/database/database.module';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, engineFailureTrace, tenant } = schema;

const round = (over: Partial<TraceRoundView> = {}): TraceRoundView => ({
  step: 'first',
  finishReason: 'stop',
  promptTokens: 100,
  completionTokens: 2,
  durationMs: 500,
  toolCalls: 0,
  ...over,
});

/** Falhas de resposta do motor interno (spec engine-call-trace). */
describe('registro de falhas do motor interno', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let repository: EngineFailureRepository;
  let modelId: string;

  const unique = () => randomBytes(4).toString('hex');

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    repository = new EngineFailureRepository(db as unknown as Database);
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
    return { tenantId: t!.id, agentId: a!.id, dialogKey: `${t!.id}:chat1` };
  }

  const entry = (
    owner: { tenantId: string; agentId: string; dialogKey: string },
    messageId: string,
    over: Partial<Parameters<EngineFailureRepository['record']>[0]> = {},
  ) => ({
    ...owner,
    messageId,
    reason: 'EMPTY_RESPONSE' as const,
    rounds: [round()],
    tools: [
      { kind: 'bitrix' as const, name: 'registrar_x', outcome: 'ok' as const, durationMs: 5 },
    ],
    ...over,
  });

  it('cada nova tentativa da mesma mensagem atualiza o mesmo registro e soma as tentativas', async () => {
    const owner = await newAgent();
    const id = `${owner.tenantId}:2304:1`;

    await repository.record(entry(owner, id));
    await repository.record(entry(owner, id, { reason: 'PROVIDER_UNAVAILABLE', rounds: [] }));
    await repository.record(entry(owner, id, { reason: 'EMPTY_RESPONSE' }));

    const rows = await db
      .select()
      .from(engineFailureTrace)
      .where(eq(engineFailureTrace.messageId, id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ attempts: 3, reason: 'EMPTY_RESPONSE', handedOff: false });
  });

  it('a marca de transferência liga ao registro da mensagem e não cria registro novo', async () => {
    const owner = await newAgent();
    const id = `${owner.tenantId}:2304:7`;
    await repository.record(entry(owner, id));

    expect(await repository.markHandedOff(owner.tenantId, id)).toBe(true);
    expect(await repository.markHandedOff(owner.tenantId, `${owner.tenantId}:2304:999`)).toBe(
      false,
    );

    const [row] = await db
      .select()
      .from(engineFailureTrace)
      .where(eq(engineFailureTrace.messageId, id));
    expect(row).toMatchObject({ handedOff: true });
    expect(row!.handedOffAt).toBeInstanceOf(Date);
    const all = await db
      .select()
      .from(engineFailureTrace)
      .where(eq(engineFailureTrace.tenantId, owner.tenantId));
    expect(all).toHaveLength(1);
  });

  it('isolamento: a marca e a leitura de outro tenant não enxergam o registro', async () => {
    const a = await newAgent();
    const b = await newAgent();
    const id = `${a.tenantId}:2304:5`;
    await repository.record(entry(a, id));

    expect(await repository.markHandedOff(b.tenantId, id)).toBe(false);
    expect(await repository.inRange(b.tenantId, b.agentId, a.dialogKey, null, null)).toEqual([]);
    expect(await repository.inRange(a.tenantId, b.agentId, a.dialogKey, null, null)).toEqual([]);
    expect(await repository.inRange(a.tenantId, a.agentId, a.dialogKey, null, null)).toHaveLength(
      1,
    );
  });

  it('lista por diálogo e intervalo, mais antigas primeiro, sem texto de conversa', async () => {
    const owner = await newAgent();
    const ids = [1, 2, 3].map((n) => `${owner.tenantId}:2304:${n}`);
    for (const [i, id] of ids.entries()) {
      await repository.record(entry(owner, id));
      await db
        .update(engineFailureTrace)
        .set({ createdAt: new Date(`2026-12-0${i + 1}T12:00:00Z`) })
        .where(eq(engineFailureTrace.messageId, id));
    }

    const all = await repository.inRange(
      owner.tenantId,
      owner.agentId,
      owner.dialogKey,
      null,
      null,
    );
    expect(all.map((f) => f.createdAt.toISOString().slice(0, 10))).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
    ]);

    const middle = await repository.inRange(
      owner.tenantId,
      owner.agentId,
      owner.dialogKey,
      new Date('2026-12-02T00:00:00Z'),
      new Date('2026-12-03T00:00:00Z'),
    );
    expect(middle.map((f) => f.createdAt.toISOString().slice(0, 10))).toEqual(['2026-12-02']);
    expect(JSON.stringify(all[0])).not.toMatch(/content|args|output/);
  });

  it('retenção: apaga em lote só os registros anteriores ao corte', async () => {
    const owner = await newAgent();
    const old = `${owner.tenantId}:2304:10`;
    const recent = `${owner.tenantId}:2304:11`;
    await repository.record(entry(owner, old));
    await repository.record(entry(owner, recent));
    await db
      .update(engineFailureTrace)
      .set({ createdAt: new Date('2020-01-01T00:00:00Z') })
      .where(eq(engineFailureTrace.messageId, old));

    const deleted = await repository.deleteOlderThan(new Date('2025-01-01T00:00:00Z'), 100);

    expect(deleted).toBeGreaterThanOrEqual(1);
    const left = await db
      .select()
      .from(engineFailureTrace)
      .where(eq(engineFailureTrace.tenantId, owner.tenantId));
    expect(left.map((f) => f.messageId)).toEqual([recent]);
  });
});
