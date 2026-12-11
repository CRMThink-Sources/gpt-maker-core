import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import { eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import Redis from 'ioredis';
import { ZodValidationPipe } from 'nestjs-zod';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ENV } from '../../src/config/config.module';
import type { Env } from '../../src/config/env';
import { AdminAuthController } from '../../src/modules/backoffice/admin-auth.controller';
import { AdminAuthGuard } from '../../src/modules/backoffice/admin-auth.guard';
import { AdminAuthService } from '../../src/modules/backoffice/admin-auth.service';
import { AgentAdminController } from '../../src/modules/backoffice/agent-admin.controller';
import { AgentAdminService } from '../../src/modules/backoffice/agent-admin.service';
import { AuditService } from '../../src/modules/backoffice/audit.service';
import { totpCode } from '../../src/modules/backoffice/credentials';
import { OperatorService } from '../../src/modules/backoffice/operator.service';
import { ChatsRepository } from '../../src/modules/chats/chats.repository';
import { ChatsService } from '../../src/modules/chats/chats.service';
import { buildTraceBlobs } from '../../src/modules/engine/response-trace';
import { CallPayloadRepository } from '../../src/modules/engine/call-payload.repository';
import { EngineFailureRepository } from '../../src/modules/engine/engine-failure.repository';
import { ResponseTraceRepository } from '../../src/modules/engine/response-trace.repository';
import { ToolCallRepository } from '../../src/modules/engine-tools/tool-call.repository';
import { PricingSettingsService } from '../../src/modules/models/pricing-settings.service';
import { contextMiddleware } from '../../src/shared/context/context.middleware';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { DB } from '../../src/shared/database/database.module';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { ApiExceptionFilter, DomainError } from '../../src/shared/http/api-exception.filter';
import { REDIS } from '../../src/shared/redis/redis.module';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const H = { 'X-Backoffice': '1' };
const currentStep = () => Math.floor(Date.now() / 30_000);

const { agent, aiModel, auditLog, conversationMessage, engineResponseTrace, engineUsage, tenant } =
  schema;

// Conversas no backoffice (specs agent-admin-view e agent-chats): toda leitura é auditada antes.
describe('backoffice: conversas do agente e rastro (auditadas)', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let pool: Pool;
  let redis: Redis;
  let db: NodePgDatabase<typeof schema>;
  let app: INestApplication;
  let pricing: PricingSettingsService;
  let operators: OperatorService;
  let support: { id: string; cookie: string };
  let gptModelId: string;
  let internalModelId: string;

  const http = () => request(app.getHttpServer());

  async function signIn(role: 'ADMIN' | 'SUPPORT') {
    const email = `op-${randomBytes(3).toString('hex')}@empresa.com`;
    const created = await operators.create({ email, name: `Op ${role}`, role });
    const first = await http()
      .post('/admin/auth/login')
      .set(H)
      .send({ email, password: created.temporaryPassword })
      .expect(200);
    const second = await http()
      .post('/admin/auth/totp')
      .set(H)
      .send({ challenge: first.body.challenge, code: totpCode(first.body.secret, currentStep()) })
      .expect(200);
    return {
      id: created.operator.id,
      cookie: String(second.headers['set-cookie']).split(';')[0]!,
    };
  }

  async function newTenant() {
    const code = randomBytes(4).toString('hex');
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

  async function newAgent(
    tenantId: string,
    over: Partial<typeof agent.$inferInsert> = {},
    internal = false,
  ) {
    const [row] = await db
      .insert(agent)
      .values({
        tenantId,
        gptmakerAgentId: internal ? null : `gm-${randomUUID()}`,
        name: 'Atendente',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId: internal ? internalModelId : gptModelId,
        behavior: 'Seja cordial e objetivo.',
        webhookTokenHash: randomUUID(),
        ...over,
      })
      .returning();
    return row!;
  }

  const get = (path: string, cookie = support.cookie) =>
    http().get(path).set(H).set('Cookie', cookie);

  const viewAudits = (agentId: string) =>
    db.select().from(auditLog).where(eq(auditLog.entityId, agentId));

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).start(),
      new RedisContainer('redis:7-alpine').start(),
    ]);
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    redis = new Redis(redisContainer.getConnectionUrl());
    const env = {
      BACKOFFICE_SESSION_IDLE_MINUTES: 120,
      BACKOFFICE_SESSION_MAX_HOURS: 12,
      BACKOFFICE_TRUSTED_DEVICE_DAYS: 30,
      BACKOFFICE_COOKIE_SECURE: false,
      BACKOFFICE_TOTP_ISSUER: 'ThinkFlow AI Backoffice',
      RECONCILIATION_TIMEZONE: 'America/Sao_Paulo',
      ENGINE_TOOL_CALL_RETENTION_DAYS: 30,
      ENGINE_HISTORY_RETENTION_DAYS: 90,
    } as Env;
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminAuthController, AgentAdminController],
      providers: [
        AdminAuthService,
        AdminAuthGuard,
        AuditService,
        OperatorService,
        PricingSettingsService,
        AgentAdminService,
        ToolCallRepository,
        ChatsService,
        ChatsRepository,
        ResponseTraceRepository,
        EngineFailureRepository,
        CallPayloadRepository,
        { provide: ENV, useValue: env },
        { provide: DB, useValue: db },
        { provide: REDIS, useValue: redis },
        { provide: APP_PIPE, useClass: ZodValidationPipe },
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(contextMiddleware);
    await app.init();
    operators = moduleRef.get(OperatorService);
    pricing = moduleRef.get(PricingSettingsService);
    await pricing.update(
      {
        creditValueBrl: 0.1,
        usdBrl: 5,
        marginPct: 100,
        avgInputTokens: 3000,
        avgOutputTokens: 500,
      },
      'teste',
    );
    const [gpt] = await db
      .insert(aiModel)
      .values({ code: 'GPT_5_MINI', displayName: 'GPT-5 Mini', creditsPerResponse: 1 })
      .returning();
    gptModelId = gpt!.id;
    const [internal] = await db
      .insert(aiModel)
      .values({
        code: 'openai/mini-teste',
        displayName: 'Mini interno',
        creditsPerResponse: 2,
        provider: 'openrouter',
        openrouterModelId: 'openai/mini-teste',
        pricePromptUsd: '0.0000004',
        priceCompletionUsd: '0.0000016',
        priceSnapshotAt: new Date(),
      })
      .returning();
    internalModelId = internal!.id;
  }, 120_000);

  beforeEach(async () => {
    await redis.flushall();
    await db.delete(auditLog);
    support = await signIn('SUPPORT');
    await db.delete(auditLog);
  });

  afterAll(async () => {
    await app?.close();
    redis?.disconnect();
    await pool?.end();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  async function converse(tenantId: string, agentId: string, dialogId: string, withTrace = false) {
    const dialogKey = `${tenantId}:${dialogId}`;
    const base = { tenantId, agentId, dialogKey };
    await db
      .insert(conversationMessage)
      .values({ ...base, role: 'USER', content: 'segredo do cliente' });
    const [answer] = await db
      .insert(conversationMessage)
      .values({ ...base, role: 'ASSISTANT', content: 'resposta sigilosa' })
      .returning();
    if (withTrace) {
      await db.insert(engineResponseTrace).values({
        ...base,
        assistantMessageId: answer!.id,
        messageId: `m-${randomUUID()}`,
        ...buildTraceBlobs(
          [],
          [
            {
              kind: 'api',
              name: 'consultar',
              outcome: 'ok',
              durationMs: 5,
              args: '{"a":1}',
              output: 'retorno bruto',
              detail: null,
            },
          ] as never,
          {
            system: 'prompt sigiloso do comportamento',
            model: 'openai/modelo',
            maxTokens: 500,
            historyMessages: 1,
            tools: ['consultar'],
          },
        ),
      });
    }
    return answer!;
  }

  const failingService = () =>
    new AgentAdminService(
      db,
      {
        record: async () => {
          throw new Error('banco fora');
        },
      } as unknown as AuditService,
      pricing,
      new ToolCallRepository(db as never),
      new ChatsService(
        new ChatsRepository(db),
        new ResponseTraceRepository(db),
        new EngineFailureRepository(db as never),
        new CallPayloadRepository(db as never),
        { ENGINE_HISTORY_RETENTION_DAYS: 90 } as Env,
      ),
      {} as Env,
    );

  describe('leitura com auditoria', () => {
    it('lista, mensagens e rastro entregam o conteúdo e gravam agent.chats.view antes', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      const answer = await converse(t.id, a.id, 'chat1', true);
      const base = `/admin/tenants/${t.id}/agents/${a.id}/chats`;

      const list = await get(base).expect(200);
      expect(list.body.items[0].dialogId).toBe('chat1');
      const messages = await get(`${base}/chat1/messages`).expect(200);
      expect(JSON.stringify(messages.body)).toContain('resposta sigilosa');
      const trace = await get(`${base}/chat1/messages/${answer.id}/trace`).expect(200);
      expect(JSON.stringify(trace.body)).toContain('retorno bruto');
      expect(trace.body.prompt).toEqual({
        system: 'prompt sigiloso do comportamento',
        truncated: false,
        model: 'openai/modelo',
        maxTokens: 500,
        historyMessages: 1,
        tools: ['consultar'],
      });

      const rows = await viewAudits(a.id);
      expect(rows).toHaveLength(3);
      for (const row of rows) {
        expect(row).toMatchObject({
          actorId: support.id,
          tenantId: t.id,
          action: 'agent.chats.view',
          entityType: 'agent',
        });
        const text = JSON.stringify(row);
        expect(text).not.toContain('segredo do cliente');
        expect(text).not.toContain('retorno bruto');
        expect(text).not.toContain('prompt sigiloso');
      }
      expect(rows.map((r) => r.after).filter(Boolean)).toEqual(
        expect.arrayContaining([
          { dialogId: 'chat1' },
          { dialogId: 'chat1', messageId: answer.id },
        ]),
      );
    });

    describe('consumo da resposta', () => {
      const traceKey = async (assistantMessageId: string) =>
        (
          await db
            .select()
            .from(engineResponseTrace)
            .where(eq(engineResponseTrace.assistantMessageId, assistantMessageId))
        )[0]!.messageId;
      const useOf = (
        owner: { tenantId: string; agentId: string },
        messageId: string,
        modelId = internalModelId,
      ) =>
        db.insert(engineUsage).values({
          tenantId: owner.tenantId,
          agentId: owner.agentId,
          modelId,
          messageId,
          promptTokens: 4651,
          completionTokens: 150,
          embeddingTokens: 9,
          estimatedCostUsd: '0.00054',
          reportedCostUsd: '0.00051',
        });

      it('o operador recebe o consumo da resposta, com o modelo', async () => {
        const t = await newTenant();
        const a = await newAgent(t.id, {}, true);
        const answer = await converse(t.id, a.id, 'chat1', true);
        await useOf({ tenantId: t.id, agentId: a.id }, await traceKey(answer.id));

        const trace = await get(
          `/admin/tenants/${t.id}/agents/${a.id}/chats/chat1/messages/${answer.id}/trace`,
        ).expect(200);

        expect(trace.body.usage).toEqual({
          model: 'openai/mini-teste',
          promptTokens: 4651,
          completionTokens: 150,
          embeddingTokens: 9,
          estimatedCostUsd: 0.00054,
          reportedCostUsd: 0.00051,
        });
      });

      it('modelo sem id no OpenRouter mostra o nome de exibição', async () => {
        const t = await newTenant();
        const a = await newAgent(t.id, {}, true);
        const answer = await converse(t.id, a.id, 'chat1', true);
        await useOf({ tenantId: t.id, agentId: a.id }, await traceKey(answer.id), gptModelId);

        const trace = await get(
          `/admin/tenants/${t.id}/agents/${a.id}/chats/chat1/messages/${answer.id}/trace`,
        ).expect(200);

        expect(trace.body.usage.model).toBe('GPT-5 Mini');
      });

      it('sem registro de uso (worker ainda não gravou ou resposta antiga): usage nulo', async () => {
        const t = await newTenant();
        const a = await newAgent(t.id, {}, true);
        const answer = await converse(t.id, a.id, 'chat1', true);

        const trace = await get(
          `/admin/tenants/${t.id}/agents/${a.id}/chats/chat1/messages/${answer.id}/trace`,
        ).expect(200);

        expect(trace.body).toMatchObject({ recorded: true, usage: null });
      });

      it('uso de outro tenant e agente com a mesma chave de mensagem nunca aparece', async () => {
        const t = await newTenant();
        const a = await newAgent(t.id, {}, true);
        const other = await newTenant();
        const otherAgent = await newAgent(other.id, {}, true);
        const answer = await converse(t.id, a.id, 'chat1', true);
        await useOf({ tenantId: other.id, agentId: otherAgent.id }, await traceKey(answer.id));

        const trace = await get(
          `/admin/tenants/${t.id}/agents/${a.id}/chats/chat1/messages/${answer.id}/trace`,
        ).expect(200);

        expect(trace.body.usage).toBeNull();
        expect(JSON.stringify(trace.body)).not.toContain('openai/mini-teste');
      });
    });

    it('sem sessão de operador recusa com 401 e não audita', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      await http().get(`/admin/tenants/${t.id}/agents/${a.id}/chats`).set(H).expect(401);
      expect(await viewAudits(a.id)).toHaveLength(0);
    });

    it('agente de outro tenant responde 404 e não grava auditoria', async () => {
      const t = await newTenant();
      const other = await newTenant();
      const a = await newAgent(other.id, {}, true);
      await get(`/admin/tenants/${t.id}/agents/${a.id}/chats`).expect(404);
      await get(`/admin/tenants/${t.id}/agents/${a.id}/chats/chat1/messages`).expect(404);
      expect(await viewAudits(a.id)).toHaveLength(0);
    });

    it('falha de auditoria: 503 e nenhum conteúdo, em lista, mensagens e rastro', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      const answer = await converse(t.id, a.id, 'chat1', true);
      const service = failingService();
      const query = { limit: 30 } as never;
      const calls = [
        () => service.chatDialogs(t.id, a.id, support.id, query),
        () => service.chatMessages(t.id, a.id, support.id, 'chat1', query),
        () => service.chatTrace(t.id, a.id, support.id, 'chat1', answer.id),
        () => service.chatResponseCall(t.id, a.id, support.id, 'chat1', answer.id, 0),
      ];
      for (const call of calls) {
        const error = await call().then(
          () => undefined,
          (e: unknown) => e,
        );
        expect(error).toBeInstanceOf(DomainError);
        expect((error as DomainError).code).toBe('AUDIT_UNAVAILABLE');
        expect((error as DomainError).getStatus()).toBe(503);
      }
    });

    describe('conteúdo das chamadas ao modelo', () => {
      const engineKey = async (assistantMessageId: string) =>
        (
          await db
            .select()
            .from(engineResponseTrace)
            .where(eq(engineResponseTrace.assistantMessageId, assistantMessageId))
        )[0]!.messageId;
      const save = (owner: { tenantId: string; agentId: string }, messageId: string) =>
        new CallPayloadRepository(db as never).saveAll(owner.tenantId, owner.agentId, messageId, [
          {
            index: 0,
            request: JSON.stringify({ messages: [{ role: 'user', content: 'pergunta sigilosa' }] }),
            response: JSON.stringify({ content: 'resposta crua do modelo' }),
            truncated: false,
            errorKind: null,
          },
        ]);

      it('entrega a request e a response e grava agent.chats.view só com ids', async () => {
        const t = await newTenant();
        const a = await newAgent(t.id, {}, true);
        const answer = await converse(t.id, a.id, 'chat1', true);
        await save({ tenantId: t.id, agentId: a.id }, await engineKey(answer.id));

        const res = await get(
          `/admin/tenants/${t.id}/agents/${a.id}/chats/chat1/messages/${answer.id}/calls/0`,
        ).expect(200);

        expect(res.body).toMatchObject({
          expired: false,
          truncated: false,
          errorKind: null,
          response: { content: 'resposta crua do modelo' },
        });
        const rows = await viewAudits(a.id);
        expect(rows).toHaveLength(1);
        expect(JSON.stringify(rows[0])).not.toContain('sigilosa');
        expect(JSON.stringify(rows[0])).not.toContain('crua');
      });

      it('conteúdo ausente ou apagado: expired, sem erro', async () => {
        const t = await newTenant();
        const a = await newAgent(t.id, {}, true);
        const answer = await converse(t.id, a.id, 'chat1', true);

        const res = await get(
          `/admin/tenants/${t.id}/agents/${a.id}/chats/chat1/messages/${answer.id}/calls/3`,
        ).expect(200);

        expect(res.body).toMatchObject({ expired: true, request: null, response: null });
      });

      it('agente de outro tenant responde 404 e não audita', async () => {
        const t = await newTenant();
        const other = await newTenant();
        const a = await newAgent(other.id, {}, true);
        const answer = await converse(other.id, a.id, 'chat1', true);

        await get(
          `/admin/tenants/${t.id}/agents/${a.id}/chats/chat1/messages/${answer.id}/calls/0`,
        ).expect(404);

        expect(await viewAudits(a.id)).toHaveLength(0);
      });
    });

    it('agente do GPTMaker: lista não suportada, sem conversas', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id);
      const res = await get(`/admin/tenants/${t.id}/agents/${a.id}/chats`).expect(200);
      expect(res.body).toMatchObject({ supported: false, items: [] });
    });
  });
});
