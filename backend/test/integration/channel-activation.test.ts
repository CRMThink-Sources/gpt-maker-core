import { randomBytes, randomUUID } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BitrixClient } from '../../src/modules/bitrix';
import { ChannelActivationService } from '../../src/modules/channel/channel-activation.service';
import { ChannelAgents } from '../../src/modules/channel/channel-agents';
import type { ChatbotService } from '../../src/modules/channel/chatbot.service';
import type { AppSession } from '../../src/modules/tenancy';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, agentBot, aiModel, tenant } = schema;

// Ligar o agente a um canal aberto (spec agent-channel-activation) com banco real e o portal
// Bitrix24 em memória: o que importa aqui é o isolamento por tenant e o vínculo `agent_bot`.
describe('ligar o agente a um canal aberto', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let modelId: string;
  let tenantA: typeof tenant.$inferSelect;
  let tenantB: typeof tenant.$inferSelect;
  let portal: Map<number, Record<string, unknown>>;
  let call: ReturnType<typeof vi.fn>;
  let service: ChannelActivationService;

  const sessionOf = (owner: typeof tenant.$inferSelect) =>
    ({ tenantId: owner.id, installationId: Number(owner.installationId) }) as AppSession;

  async function newTenant() {
    const code = randomBytes(3).toString('hex');
    const [row] = await db
      .insert(tenant)
      .values({
        installationId: String(Math.floor(Math.random() * 1_000_000)),
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
      })
      .returning();
    return row!;
  }

  async function newAgent(
    owner: typeof tenant.$inferSelect,
    botId: number | null,
    values: Partial<typeof agent.$inferInsert> = {},
  ) {
    const [row] = await db
      .insert(agent)
      .values({
        tenantId: owner.id,
        gptmakerAgentId: `gm-${randomUUID()}`,
        name: 'Ana',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId,
        webhookTokenHash: randomUUID(),
        ...values,
      })
      .returning();
    if (botId !== null) {
      await db.insert(agentBot).values({
        agentId: row!.id,
        tenantId: owner.id,
        botId: String(botId),
        botCode: `code-${row!.id}`,
      });
    }
    return row!;
  }

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    const [model] = await db
      .insert(aiModel)
      .values({ code: 'GPT_5_MINI', displayName: 'GPT-5 Mini', creditsPerResponse: 1 })
      .returning();
    modelId = model!.id;
  });

  beforeEach(async () => {
    await db.delete(agentBot);
    await db.delete(agent);
    tenantA = await newTenant();
    tenantB = await newTenant();
    portal = new Map([
      [
        1,
        {
          ID: '1',
          LINE_NAME: 'WhatsApp',
          ACTIVE: 'Y',
          WELCOME_BOT_ENABLE: 'N',
          WELCOME_BOT_ID: '0',
        },
      ],
    ]);
    call = vi.fn(async (_installation: number, method: string, params: Record<string, unknown>) => {
      if (method === 'imopenlines.config.list.get') return { result: [...portal.values()] };
      const line = portal.get(params.CONFIG_ID as number);
      if (method === 'imopenlines.config.get') return { result: line ?? false };
      if (method === 'imopenlines.config.update' && line) {
        const patch = params.PARAMS as Record<string, unknown>;
        Object.assign(line, {
          ...patch,
          WELCOME_BOT_ID: String(patch.WELCOME_BOT_ID ?? line.WELCOME_BOT_ID),
        });
        return { result: true };
      }
      throw new Error(`inesperado: ${method}`);
    });
    service = new ChannelActivationService(
      { call, batch: vi.fn() } as unknown as BitrixClient,
      new ChannelAgents(db),
      { syncAgent: vi.fn() } as unknown as ChatbotService,
    );
  });

  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  it('liga, mostra o estado e desliga', async () => {
    const row = await newAgent(tenantA, 55);

    expect(await service.state(sessionOf(tenantA), row.id)).toEqual({ status: 'none' });
    expect(await service.attach(sessionOf(tenantA), row.id, 1, false)).toEqual({
      status: 'attending',
      channels: [{ id: 1, name: 'WhatsApp' }],
    });
    expect(portal.get(1)).toMatchObject({ WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '55' });
    expect(await service.detach(sessionOf(tenantA), row.id, 1)).toEqual({ status: 'none' });
  });

  it('agente de outro tenant responde 404 e o Bitrix não é consultado', async () => {
    const foreign = await newAgent(tenantB, 77);

    await expect(service.state(sessionOf(tenantA), foreign.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.attach(sessionOf(tenantA), foreign.id, 1, false)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.options(sessionOf(tenantA), foreign.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(call).not.toHaveBeenCalled();
  });

  it('agente removido responde 404', async () => {
    const removed = await newAgent(tenantA, 55, { status: 'DELETED' });
    await expect(service.state(sessionOf(tenantA), removed.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('bot de outro agente do mesmo tenant aparece pelo nome e exige confirmação para substituir', async () => {
    const mine = await newAgent(tenantA, 55, { name: 'Vendas' });
    await newAgent(tenantA, 99, { name: 'Suporte' });
    portal.set(1, { ...portal.get(1)!, WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '99' });

    const { channels } = await service.options(sessionOf(tenantA), mine.id);
    expect(channels[0]!.currentBot).toMatchObject({ kind: 'otherAgent', agentName: 'Suporte' });
    await expect(service.attach(sessionOf(tenantA), mine.id, 1, false)).rejects.toMatchObject({
      code: 'CHANNEL_HAS_OTHER_BOT',
    });
    await service.attach(sessionOf(tenantA), mine.id, 1, true);
    expect(portal.get(1)).toMatchObject({ WELCOME_BOT_ID: '55' });
  });

  it('o mapa de estado só traz agentes do tenant da sessão', async () => {
    const a = await newAgent(tenantA, 55);
    const b = await newAgent(tenantB, 77);
    const map = await service.statusMap(sessionOf(tenantA));
    expect(Object.keys(map)).toEqual([a.id]);
    expect(map[b.id]).toBeUndefined();
  });
});
