import { randomBytes, randomUUID } from 'node:crypto';
import type { BusinessHours, InactivityRules } from '@gptmaker/contracts';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import { and, eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import Redis from 'ioredis';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BitrixClient } from '../../src/modules/bitrix/bitrix.client';
import { HumanAttendance } from '../../src/modules/channel/human-attendance';
import { HumanHandoff } from '../../src/modules/channel/human-handoff';
import { InactivityClock } from '../../src/modules/channel/inactivity-clock';
import { InactivityRepository } from '../../src/modules/channel/inactivity.repository';
import { InactivityService } from '../../src/modules/channel/inactivity.service';
import { ConversationHistoryRepository } from '../../src/modules/engine/conversation-history.repository';
import { ConversationHistoryService } from '../../src/modules/engine/conversation-history.service';
import type { GptMakerClient } from '../../src/modules/gptmaker/gptmaker.client';
import type { Tenant } from '../../src/modules/tenancy/tenant.service';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import type { Database } from '../../src/shared/database/database.module';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';
import { WireMock } from '../support/wiremock';

const { agent, agentBot, aiModel, conversationMessage, dialogState, tenant } = schema;
const SEND = '/rest/imbot.v2.Chat.Message.send.json';
const OPERATOR = '/rest/imopenlines.bot.session.operator.json';

/** Segunda-feira, 15:00 UTC. */
const REPLY_AT = new Date('2026-03-02T15:00:00Z');
const at = (minutes: number, from = REPLY_AT) => new Date(from.getTime() + minutes * 60_000);

const msg = (afterMinutes: number, message = 'Ainda está por aí?') => ({
  afterMinutes,
  action: 'SEND_MESSAGE' as const,
  message,
});
const transfer = (afterMinutes: number) => ({ afterMinutes, action: 'TRANSFER' as const });
const DEFAULT_RULES: InactivityRules = [msg(10), transfer(30)];

// Inatividade do agente de motor interno (spec agent-inactivity).
describe('inatividade do agente', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let wiremock: WireMock;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let redis: Redis;
  let service: InactivityService;
  let clock: InactivityClock;
  let owner: Tenant;
  let internalModelId: string;
  let gptmakerModelId: string;

  const ok = (result: unknown) => ({ status: 200, jsonBody: { result } });

  async function stubBitrix(send: { status: number; jsonBody: unknown } = ok({ id: 1 })) {
    await wiremock.stub({ request: { method: 'POST', urlPath: SEND }, response: send });
    await wiremock.stub({ request: { method: 'POST', urlPath: OPERATOR }, response: ok(true) });
  }

  /** Agente de motor interno (padrão) com bot, e o diálogo com a contagem já em andamento. */
  async function seed(
    options: {
      rules?: InactivityRules | null;
      step?: number;
      replyAt?: Date | null;
      humanActive?: boolean;
      hours?: BusinessHours | null;
      status?: 'ACTIVE' | 'INACTIVE';
      engine?: 'internal' | 'gptmaker';
      dialogId?: string;
      owner?: Tenant;
    } = {},
  ) {
    const tenantRow = options.owner ?? owner;
    const dialogId = options.dialogId ?? `chat${Math.floor(Math.random() * 1e9)}`;
    const [created] = await db
      .insert(agent)
      .values({
        tenantId: tenantRow.id,
        gptmakerAgentId: options.engine === 'gptmaker' ? `gm-${randomUUID()}` : null,
        name: 'Ana',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId: options.engine === 'gptmaker' ? gptmakerModelId : internalModelId,
        webhookTokenHash: randomUUID(),
        inactivityRules: options.rules === undefined ? DEFAULT_RULES : options.rules,
        businessHours: options.hours ?? null,
        status: options.status ?? 'ACTIVE',
      })
      .returning();
    const agentId = created!.id;
    await db.insert(agentBot).values({
      agentId,
      tenantId: tenantRow.id,
      botId: String(Math.floor(Math.random() * 1e6)),
      botCode: `bot_${randomBytes(4).toString('hex')}`,
    });
    await db.insert(dialogState).values({
      tenantId: tenantRow.id,
      dialogId,
      agentId,
      lastAgentReplyAt: options.replyAt === undefined ? REPLY_AT : options.replyAt,
      inactivityStep: options.step ?? 0,
      humanActive: options.humanActive ?? false,
    });
    return { agentId, dialogId };
  }

  const stateOf = async (dialogId: string, of: Tenant = owner) =>
    (
      await db
        .select()
        .from(dialogState)
        .where(and(eq(dialogState.tenantId, of.id), eq(dialogState.dialogId, dialogId)))
    )[0]!;
  const sends = () => wiremock.count('POST', SEND);
  const transfers = () => wiremock.count('POST', OPERATOR);
  const historyOf = async (agentId: string) =>
    db
      .select({ role: conversationMessage.role })
      .from(conversationMessage)
      .where(eq(conversationMessage.agentId, agentId));

  beforeAll(async () => {
    [postgres, redisContainer, wiremock] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).start(),
      new RedisContainer('redis:7-alpine').start(),
      WireMock.start(),
    ]);
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    redis = new Redis(redisContainer.getConnectionUrl());
    const bitrix = new BitrixClient(
      {
        get: async () => ({
          accessToken: 'portal-token',
          expiresAt: new Date(Date.now() + 3_600_000),
          endpoint: `${wiremock.baseUrl}/rest/`,
        }),
        refresh: async () => {
          throw new Error('não esperado');
        },
      },
      { timeoutMs: 5000, maxAttempts: 1, acquire: async () => {} },
    );
    const handoff = new HumanHandoff(
      new HumanAttendance(db, redis),
      bitrix,
      {} as GptMakerClient, // agente interno não tem chat no GPTMaker
      db,
    );
    clock = new InactivityClock(db);
    service = new InactivityService(
      new InactivityRepository(db),
      bitrix,
      handoff,
      new ConversationHistoryService(new ConversationHistoryRepository(db as unknown as Database)),
      redis,
    );

    const code = randomBytes(3).toString('hex');
    const [row] = await db
      .insert(tenant)
      .values({ installationId: '77', memberId: code, domain: `${code}.b24.com`, tenantCode: code })
      .returning();
    owner = row!;
    const [internal] = await db
      .insert(aiModel)
      .values({
        code: 'openai/interno-x',
        displayName: 'Interno',
        creditsPerResponse: 1,
        provider: 'openrouter',
        openrouterModelId: 'openai/interno-x',
        pricePromptUsd: '0.0000004',
        priceCompletionUsd: '0.0000016',
        priceSnapshotAt: new Date(),
      })
      .returning();
    const [gm] = await db
      .insert(aiModel)
      .values({ code: 'GPT_5_MINI', displayName: 'GPT-5 Mini', creditsPerResponse: 1 })
      .returning();
    internalModelId = internal!.id;
    gptmakerModelId = gm!.id;
  });

  beforeEach(async () => {
    await wiremock.reset();
    await redis.flushall();
    await db.delete(conversationMessage);
    await db.delete(dialogState);
    await db.delete(agentBot);
    await db.delete(agent);
  });

  afterAll(async () => {
    await redis?.quit();
    await pool?.end();
    await Promise.all([postgres?.stop(), redisContainer?.stop(), wiremock?.stop()]);
  });

  describe('degraus medidos a partir da resposta', () => {
    it('mensagem aos 10 min e transferência aos 30 min, cada um uma vez', async () => {
      await stubBitrix();
      const { agentId, dialogId } = await seed();

      await service.run(at(9));
      expect(await sends()).toBe(0);

      await service.run(at(10));
      expect(await sends()).toBe(1);
      expect(await wiremock.bodies('POST', SEND)).toMatchObject([
        { dialogId, fields: { message: 'Ainda está por aí?' } },
      ]);
      expect(await stateOf(dialogId)).toMatchObject({ inactivityStep: 1, humanActive: false });
      // A fala entra no histórico do agente, sem tokens.
      expect(await historyOf(agentId)).toEqual([{ role: 'ASSISTANT' }]);

      // Repetir a varredura não reenvia o degrau já cumprido.
      await service.run(at(15));
      expect(await sends()).toBe(1);
      expect(await transfers()).toBe(0);

      // A mensagem automática não reiniciou a contagem: a transferência é aos 30 min da resposta.
      await service.run(at(30));
      expect(await transfers()).toBe(1);
      expect(await stateOf(dialogId)).toMatchObject({ inactivityStep: 2, humanActive: true });

      // Depois da transferência nada mais dispara.
      await service.run(at(300));
      expect(await sends()).toBe(1);
      expect(await transfers()).toBe(1);
    });

    it('vários degraus vencidos de uma vez: executa só o de maior prazo', async () => {
      await stubBitrix();
      const { dialogId } = await seed();
      await service.run(at(45));
      expect(await sends()).toBe(0);
      expect(await transfers()).toBe(1);
      expect(await stateOf(dialogId)).toMatchObject({ inactivityStep: 2 });
    });

    it('a mensagem do cliente zera a contagem e reabre os degraus', async () => {
      await stubBitrix();
      const { dialogId, agentId } = await seed({ step: 1 });

      await clock.resetByCustomer(owner.id, dialogId);
      expect(await stateOf(dialogId)).toMatchObject({ lastAgentReplyAt: null, inactivityStep: 0 });
      await service.run(at(60));
      expect(await sends()).toBe(0);
      expect(await transfers()).toBe(0);

      // O agente responde de novo: a contagem recomeça e os dois degraus valem outra vez.
      await clock.markAgentReplied({ tenantId: owner.id, agentId, dialogId, now: at(60) });
      await service.run(at(70));
      expect(await sends()).toBe(1);
    });
  });

  describe('quando não dispara', () => {
    it.each([
      ['atendimento humano ativo', { humanActive: true }],
      ['agente inativo', { status: 'INACTIVE' as const }],
      ['agente do motor do GPTMaker', { engine: 'gptmaker' as const }],
      ['agente sem degraus', { rules: null }],
      ['sem contagem (cliente falou por último)', { replyAt: null }],
      ['resposta com mais de 24 horas', { replyAt: at(-25 * 60) }],
    ])('%s', async (_nome, options) => {
      await stubBitrix();
      const { dialogId } = await seed(options);
      await service.run(at(40));
      expect(await sends()).toBe(0);
      expect(await transfers()).toBe(0);
      expect((await stateOf(dialogId)).inactivityStep).toBe(0);
    });

    it('portal que não está ativo não recebe', async () => {
      await stubBitrix();
      await db.update(tenant).set({ status: 'AUTH_ERROR' }).where(eq(tenant.id, owner.id));
      try {
        await seed();
        await service.run(at(40));
        expect(await sends()).toBe(0);
        expect(await transfers()).toBe(0);
      } finally {
        await db.update(tenant).set({ status: 'ACTIVE' }).where(eq(tenant.id, owner.id));
      }
    });

    it('fora do horário adia o degrau e executa quando o horário volta', async () => {
      await stubBitrix();
      const hours: BusinessHours = {
        timezone: 'UTC',
        days: {
          mon: [{ start: '09:00', end: '18:00' }],
          tue: [{ start: '09:00', end: '18:00' }],
          wed: [],
          thu: [],
          fri: [],
          sat: [],
          sun: [],
        },
      };
      const replyAt = new Date('2026-03-02T17:50:00Z');
      const { dialogId } = await seed({ rules: [msg(30)], hours, replyAt });

      await service.run(at(30, replyAt)); // 18:20, já fora do expediente
      expect(await sends()).toBe(0);
      expect(await stateOf(dialogId)).toMatchObject({ inactivityStep: 0 });

      await service.run(new Date('2026-03-03T09:00:00Z')); // abriu de novo, ainda dentro de 24 h
      expect(await sends()).toBe(1);
      expect(await stateOf(dialogId)).toMatchObject({ inactivityStep: 1 });
    });

    it('adiado além de 24 horas da resposta o degrau é descartado', async () => {
      await stubBitrix();
      const hours: BusinessHours = {
        timezone: 'UTC',
        days: {
          mon: [{ start: '09:00', end: '18:00' }],
          tue: [],
          wed: [{ start: '09:00', end: '18:00' }],
          thu: [],
          fri: [],
          sat: [],
          sun: [],
        },
      };
      const replyAt = new Date('2026-03-02T17:50:00Z');
      await seed({ rules: [msg(30)], hours, replyAt });
      await service.run(new Date('2026-03-04T09:00:00Z'));
      expect(await sends()).toBe(0);
    });
  });

  describe('falhas na ação', () => {
    it('falha transitória: o degrau volta e a mensagem sai uma só vez na tentativa seguinte', async () => {
      const { dialogId } = await seed({ rules: [msg(10)] });
      await stubBitrix({ status: 503, jsonBody: { error: 'indisponível' } });

      const failed = await service.run(at(10));
      expect(failed.failed).toBe(1);
      expect(await stateOf(dialogId)).toMatchObject({ inactivityStep: 0 });
      expect(await historyOf((await stateOf(dialogId)).agentId)).toEqual([]);

      await wiremock.reset();
      await stubBitrix();
      await service.run(at(11));
      expect(await sends()).toBe(1);
      expect(await stateOf(dialogId)).toMatchObject({ inactivityStep: 1 });
    });

    it('recusa definitiva do Bitrix: registra, dá o degrau por cumprido e não repete', async () => {
      const { dialogId } = await seed({ rules: [msg(10)] });
      await stubBitrix({
        status: 400,
        jsonBody: { error: 'ERROR_INVALID_DIALOG', error_description: 'x' },
      });
      await service.run(at(10));
      await service.run(at(12));
      expect(await sends()).toBe(1);
      expect(await stateOf(dialogId)).toMatchObject({ inactivityStep: 1 });
    });
  });

  describe('transferência com falha transitória', () => {
    it('desfaz o atendimento humano e retenta na varredura seguinte', async () => {
      const { dialogId } = await seed({ rules: [transfer(10)] });
      await wiremock.stub({
        request: { method: 'POST', urlPath: OPERATOR },
        response: { status: 503, jsonBody: { error: 'indisponível' } },
      });

      const failed = await service.run(at(10));
      expect(failed.failed).toBe(1);
      // Sem desfazer, o diálogo ficaria como humano e fora da varredura para sempre.
      expect(await stateOf(dialogId)).toMatchObject({ humanActive: false, inactivityStep: 0 });

      await wiremock.reset();
      await stubBitrix();
      await service.run(at(11));
      expect(await transfers()).toBe(1);
      expect(await stateOf(dialogId)).toMatchObject({ humanActive: true, inactivityStep: 1 });
    });
  });

  describe('prazo ainda não vencido', () => {
    it('só entram na varredura os diálogos cujo próximo degrau já venceu', async () => {
      const repository = new InactivityRepository(db);
      await seed({ rules: [msg(10), transfer(30)] });
      expect(await repository.candidates(at(9), 10)).toHaveLength(0);
      expect(await repository.candidates(at(10), 10)).toHaveLength(1);

      // Com o primeiro degrau cumprido, vale o prazo do segundo.
      await db.update(dialogState).set({ inactivityStep: 1 });
      expect(await repository.candidates(at(20), 10)).toHaveLength(0);
      expect(await repository.candidates(at(30), 10)).toHaveLength(1);
    });
  });

  describe('isolamento entre portais (mesmo dialogId)', () => {
    let other: Tenant;
    beforeAll(async () => {
      const code = randomBytes(3).toString('hex');
      const [row] = await db
        .insert(tenant)
        .values({
          installationId: '78',
          memberId: code,
          domain: `${code}.b24.com`,
          tenantCode: code,
        })
        .returning();
      other = row!;
    });

    it('cada portal cumpre o próprio degrau, e o zeramento de um não alcança o outro', async () => {
      await stubBitrix();
      const a = await seed({ rules: [msg(10)], dialogId: 'chat-igual' });
      const b = await seed({ rules: [msg(10)], dialogId: 'chat-igual', owner: other });

      await service.run(at(10));
      expect(await sends()).toBe(2);
      expect(await stateOf('chat-igual')).toMatchObject({ agentId: a.agentId, inactivityStep: 1 });
      expect(await stateOf('chat-igual', other)).toMatchObject({
        agentId: b.agentId,
        inactivityStep: 1,
      });

      await clock.markAgentReplied({
        tenantId: other.id,
        agentId: b.agentId,
        dialogId: 'chat-igual',
        now: at(20),
      });
      await clock.resetByCustomer(owner.id, 'chat-igual');
      expect(await stateOf('chat-igual')).toMatchObject({ lastAgentReplyAt: null });
      expect(await stateOf('chat-igual', other)).toMatchObject({
        lastAgentReplyAt: at(20),
        inactivityStep: 0,
      });
    });
  });

  it('duas varreduras ao mesmo tempo: um único envio por degrau', async () => {
    await stubBitrix();
    const { dialogId } = await seed({ rules: [msg(10)] });
    await Promise.all([service.run(at(10)), service.run(at(10))]);
    expect(await sends()).toBe(1);
    expect(await stateOf(dialogId)).toMatchObject({ inactivityStep: 1 });
  });
});
