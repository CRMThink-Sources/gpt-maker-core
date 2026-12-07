import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import {
  ToolCallRepository,
  type ToolCallEntry,
} from '../../src/modules/engine-tools/tool-call.repository';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, engineToolCall, tenant } = schema;

/** Registro das ferramentas do motor (spec engine-tool-call-log, design D1, D5 e D6). */
describe('ToolCallRepository', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let repo: ToolCallRepository;

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    repo = new ToolCallRepository(db as never);
  });

  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  const unique = () => randomBytes(4).toString('hex');

  async function createAgent() {
    const code = unique();
    const [model] = await db
      .insert(aiModel)
      .values({ code: `M_${code}`, displayName: 'Modelo', creditsPerResponse: 1 })
      .returning();
    const [owner] = await db
      .insert(tenant)
      .values({
        installationId: code,
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
      })
      .returning();
    const [row] = await db
      .insert(agent)
      .values({
        tenantId: owner!.id,
        gptmakerAgentId: null,
        name: `Agente ${code}`,
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId: model!.id,
        webhookTokenHash: code,
      })
      .returning();
    return { tenantId: owner!.id, agentId: row!.id };
  }

  const entry = (
    who: { tenantId: string; agentId: string },
    over: Partial<ToolCallEntry> = {},
  ): ToolCallEntry => ({
    ...who,
    kind: 'bitrix',
    toolName: 'registrar_pedido_ab12cd',
    outcome: 'ok',
    durationMs: 120,
    source: 'channel',
    messageId: `msg-${unique()}`,
    ...over,
  });

  const window = (who: { tenantId: string; agentId: string }) => ({
    ...who,
    from: new Date(Date.now() - 3_600_000),
    to: new Date(Date.now() + 3_600_000),
  });

  it('grava e lista só os metadados, sem nome quando a ferramenta não existe', async () => {
    const who = await createAgent();
    await repo.record(entry(who));
    await repo.record(
      entry(who, { kind: 'unknown', toolName: null, outcome: 'not_found', durationMs: 3 }),
    );

    const page = await repo.list(window(who), 10);
    expect(page.items).toHaveLength(2);
    expect(page.items.map((i) => i.toolName).sort()).toEqual([null, 'registrar_pedido_ab12cd']);
    expect(Object.keys(page.items[0]!).sort()).toEqual(
      [
        'createdAt',
        'durationMs',
        'id',
        'kind',
        'messageId',
        'outcome',
        'source',
        'toolName',
      ].sort(),
    );
  });

  it('não devolve registro de outro tenant nem de outro agente', async () => {
    const mine = await createAgent();
    const other = await createAgent();
    await repo.record(entry(mine));
    await repo.record(entry(other));

    expect((await repo.list(window(mine), 10)).items).toHaveLength(1);
    // Mesmo agente com o tenant de outro portal: nada.
    const crossed = { tenantId: other.tenantId, agentId: mine.agentId };
    expect((await repo.list(window(crossed), 10)).items).toHaveLength(0);
    expect(await repo.summary(window(crossed))).toEqual([]);
  });

  it('filtra por origem, resultado e origem da conversa', async () => {
    const who = await createAgent();
    await repo.record(entry(who, { kind: 'bitrix', outcome: 'ok' }));
    await repo.record(entry(who, { kind: 'api', outcome: 'failed' }));
    await repo.record(entry(who, { kind: 'crm', outcome: 'ok', source: 'test' }));

    const failed = await repo.list({ ...window(who), outcome: 'failed' }, 10);
    expect(failed.items.map((i) => i.kind)).toEqual(['api']);
    const tests = await repo.list({ ...window(who), source: 'test' }, 10);
    expect(tests.items.map((i) => i.kind)).toEqual(['crm']);
    const bitrix = await repo.list({ ...window(who), kind: 'bitrix' }, 10);
    expect(bitrix.items).toHaveLength(1);
  });

  it('resume por origem e resultado com a mesma janela e filtros', async () => {
    const who = await createAgent();
    await repo.record(entry(who, { kind: 'bitrix', outcome: 'ok', durationMs: 100 }));
    await repo.record(entry(who, { kind: 'bitrix', outcome: 'ok', durationMs: 300 }));
    await repo.record(entry(who, { kind: 'api', outcome: 'timeout', durationMs: 11_000 }));

    expect(await repo.summary(window(who))).toEqual([
      { kind: 'api', outcome: 'timeout', count: 1, avgMs: 11_000 },
      { kind: 'bitrix', outcome: 'ok', count: 2, avgMs: 200 },
    ]);
    expect(await repo.summary({ ...window(who), kind: 'api' })).toHaveLength(1);
  });

  it('período vazio devolve lista e resumo vazios, não erro', async () => {
    const who = await createAgent();
    await repo.record(entry(who));
    const past = {
      ...who,
      from: new Date(Date.now() - 7_200_000),
      to: new Date(Date.now() - 3_600_000),
    };
    expect(await repo.list(past, 10)).toEqual({ items: [], nextCursor: null });
    expect(await repo.summary(past)).toEqual([]);
  });

  it('pagina por cursor sem repetir nem pular, mesmo com o mesmo instante', async () => {
    const who = await createAgent();
    // Cinco linhas no mesmo instante: o desempate é pelo id, não pelo milissegundo.
    const at = new Date();
    await db
      .insert(engineToolCall)
      .values(Array.from({ length: 5 }, () => ({ ...entry(who), createdAt: at })));
    await repo.record(entry(who));

    const seen: string[] = [];
    let cursor: string | undefined;
    for (let guard = 0; guard < 10; guard++) {
      const page = await repo.list(window(who), 2, cursor);
      seen.push(...page.items.map((i) => i.id));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    expect(seen).toHaveLength(6);
    expect(new Set(seen).size).toBe(6);
  });

  it('cursor adulterado vale como primeira página, não como erro', async () => {
    const who = await createAgent();
    await repo.record(entry(who));
    const page = await repo.list(window(who), 10, 'isto-nao-e-um-cursor');
    expect(page.items).toHaveLength(1);
    const injected = Buffer.from(
      JSON.stringify({ at: "'; drop table engine_tool_call; --", id: 'x' }),
    ).toString('base64url');
    expect((await repo.list(window(who), 10, injected)).items).toHaveLength(1);
  });

  it('apaga só o vencido, em lotes', async () => {
    const who = await createAgent();
    const old = new Date(Date.now() - 40 * 86_400_000);
    await db.insert(engineToolCall).values([
      { ...entry(who), createdAt: old },
      { ...entry(who), createdAt: old },
      { ...entry(who), createdAt: old },
    ]);
    await repo.record(entry(who));
    const cutoff = new Date(Date.now() - 30 * 86_400_000);

    expect(await repo.purgeOlderThan(cutoff, 2)).toBe(2);
    expect(await repo.purgeOlderThan(cutoff, 2)).toBe(1);
    expect(await repo.purgeOlderThan(cutoff, 2)).toBe(0);
    const wide = { ...who, from: new Date(0), to: new Date(Date.now() + 3_600_000) };
    expect((await repo.list(wide, 10)).items).toHaveLength(1);
  });
});
