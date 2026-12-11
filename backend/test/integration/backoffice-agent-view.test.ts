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

const {
  agent,
  agentFunctionConfig,
  agentFunctionTemplate,
  agentFunctionTemplateVersion,
  agentIntention,
  aiModel,
  auditLog,
  conversationMessage,
  creditLedger,
  engineToolCall,
  engineUsage,
  responseAnalysis,
  tenant,
  training,
} = schema;

// Visão do agente no backoffice (spec agent-admin-view): ficha, conteúdo, auditoria e uso.
describe('backoffice: visão do agente', () => {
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

  describe('acesso', () => {
    it.each(['', '/usage'])('sem sessão de operador %s recusa com 401', async (suffix) => {
      const t = await newTenant();
      const a = await newAgent(t.id);
      await http().get(`/admin/tenants/${t.id}/agents/${a.id}${suffix}`).set(H).expect(401);
      expect(await viewAudits(a.id)).toHaveLength(0);
    });

    it('operador de suporte (só consulta) consegue abrir a ficha', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id);
      await get(`/admin/tenants/${t.id}/agents/${a.id}`).expect(200);
    });
  });

  describe('ficha e conteúdo', () => {
    it('mostra a configuração, o conteúdo treinado e as funções sem o texto integral', async () => {
      const t = await newTenant();
      const a = await newAgent(
        t.id,
        {
          jobName: 'SDR',
          jobSite: 'https://exemplo.com',
          outOfHoursMessage: 'Voltamos amanhã',
          settings: { enabledHumanTransfer: true },
        },
        false,
      );
      await db.insert(training).values([
        {
          tenantId: t.id,
          agentId: a.id,
          type: 'TEXT',
          content: 'SEGREDO-DO-CLIENTE-NO-TEXTO',
          status: 'DONE',
          tags: ['preço'],
        },
        {
          tenantId: t.id,
          agentId: a.id,
          type: 'DOCUMENT',
          documentName: 'manual.pdf',
          documentKey: 'chave/privada.pdf',
          status: 'DONE',
        },
        {
          tenantId: t.id,
          agentId: a.id,
          type: 'WEBSITE',
          url: 'https://usuario:senha@loja.exemplo.com/caminho?token=abc',
          status: 'PROCESSING',
        },
        {
          tenantId: t.id,
          agentId: a.id,
          type: 'TEXT',
          content: 'apagado',
          status: 'DONE',
          deletedAt: new Date(),
        },
      ]);
      await db.insert(agentIntention).values({
        tenantId: t.id,
        agentId: a.id,
        name: 'Consultar pedido',
        whenToUse: 'Quando perguntar do pedido',
        httpMethod: 'GET',
        url: 'https://api.cliente.com/pedido',
        headers: [{ name: 'Authorization', valueEncrypted: 'v1:cifrado' }],
      });
      const [template] = await db
        .insert(agentFunctionTemplate)
        .values({
          code: `sdr-${randomBytes(3).toString('hex')}`,
          name: 'SDR',
          description: 'Qualifica leads',
          draft: {} as never,
        })
        .returning();
      const [version] = await db
        .insert(agentFunctionTemplateVersion)
        .values({ templateId: template!.id, version: 3, content: {} as never })
        .returning();
      await db.insert(agentFunctionConfig).values({
        agentId: a.id,
        tenantId: t.id,
        templateId: template!.id,
        versionId: version!.id,
      });

      const res = await get(`/admin/tenants/${t.id}/agents/${a.id}`).expect(200);
      const body = res.body;
      expect(body).toMatchObject({
        id: a.id,
        tenantId: t.id,
        engine: 'gptmaker',
        model: 'GPT-5 Mini',
        behavior: 'Seja cordial e objetivo.',
        jobName: 'SDR',
        outOfHoursMessage: 'Voltamos amanhã',
        settings: { enabledHumanTransfer: true },
      });
      expect(body.gptmakerAgentId).toBe(a.gptmakerAgentId);
      expect(body.trainings).toHaveLength(3);
      expect(body.trainings.map((x: { source: string | null }) => x.source).sort()).toEqual(
        [null, 'loja.exemplo.com', 'manual.pdf'].sort(),
      );
      expect(body.intentions).toEqual([
        expect.objectContaining({ name: 'Consultar pedido', kind: 'WEBHOOK', active: true }),
      ]);
      expect(body.functions).toEqual([
        {
          templateCode: expect.any(String),
          templateName: 'SDR',
          version: 3,
          mode: 'SIMPLE',
          publicationStatus: 'IDLE',
        },
      ]);
      const raw = JSON.stringify(body);
      for (const leak of ['SEGREDO-DO-CLIENTE', 'senha', 'token=abc', 'chave/privada', 'cifrado']) {
        expect(raw).not.toContain(leak);
      }
    });

    it('agente interno aparece sem espelho no GPTMaker', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      const res = await get(`/admin/tenants/${t.id}/agents/${a.id}`).expect(200);
      expect(res.body.engine).toBe('internal');
      expect(res.body.gptmakerAgentId).toBeNull();
      expect(res.body.model).toBe('Mini interno');
    });

    it('avisa quando o modelo não suporta ferramentas e há intenção ativa; sem aviso se desconhecido', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      await db.insert(agentIntention).values([
        {
          tenantId: t.id,
          agentId: a.id,
          name: 'agendar',
          whenToUse: 'quando pedirem',
          httpMethod: 'POST',
          url: 'https://exemplo.test/api',
          active: true,
        },
        {
          tenantId: t.id,
          agentId: a.id,
          name: 'cancelar',
          whenToUse: 'quando pedirem',
          httpMethod: 'POST',
          url: 'https://exemplo.test/api',
          active: false,
        },
      ]);

      const unknown = await get(`/admin/tenants/${t.id}/agents/${a.id}`).expect(200);
      expect(unknown.body.toolsWarning).toBeNull();

      // O modelo é compartilhado entre os testes: volta a desconhecido no fim.
      await db.update(aiModel).set({ supportsTools: false }).where(eq(aiModel.id, a.modelId));
      try {
        const warned = await get(`/admin/tenants/${t.id}/agents/${a.id}`).expect(200);
        expect(warned.body.toolsWarning).toEqual({ activeIntentions: 1 });
      } finally {
        await db.update(aiModel).set({ supportsTools: null }).where(eq(aiModel.id, a.modelId));
      }
    });

    it('responde 404 para agente de outro tenant, removido ou inexistente, sem auditar', async () => {
      const mine = await newTenant();
      const other = await newTenant();
      const foreign = await newAgent(other.id);
      const removed = await newAgent(mine.id, { status: 'DELETED' });
      for (const id of [foreign.id, removed.id, randomUUID()]) {
        const res = await get(`/admin/tenants/${mine.id}/agents/${id}`).expect(404);
        expect(res.body.error.code).toBe('AGENT_NOT_FOUND');
        expect(JSON.stringify(res.body)).not.toContain('Atendente');
        expect(await viewAudits(id)).toHaveLength(0);
      }
    });

    it('recusa ids que não são UUID', async () => {
      await get('/admin/tenants/abc/agents/def').expect(400);
    });
  });

  describe('auditoria da leitura', () => {
    it('grava agent.view com operador, tenant e agente, sem copiar o conteúdo', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id);
      await get(`/admin/tenants/${t.id}/agents/${a.id}`).expect(200);
      await get(`/admin/tenants/${t.id}/agents/${a.id}`).expect(200);
      const rows = await viewAudits(a.id);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        actorId: support.id,
        actorType: 'OPERATOR',
        tenantId: t.id,
        action: 'agent.view',
        entityType: 'agent',
        entityId: a.id,
      });
      expect(JSON.stringify(rows[0])).not.toContain('Seja cordial');
    });

    it('não entrega a ficha quando a auditoria falha', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id);
      const failing = new AgentAdminService(
        db,
        {
          record: async () => {
            throw new Error('banco fora');
          },
        } as unknown as AuditService,
        pricing,
        new ToolCallRepository(db as never),
        {} as never,
        { ENGINE_TOOL_CALL_RETENTION_DAYS: 30 } as Env,
      );
      const error = await failing.view(t.id, a.id, support.id).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('AUDIT_UNAVAILABLE');
      expect((error as DomainError).getStatus()).toBe(503);
    });

    it('a consulta de uso não grava agent.view', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      await get(`/admin/tenants/${t.id}/agents/${a.id}/usage`).expect(200);
      expect(await viewAudits(a.id)).toHaveLength(0);
    });
  });

  describe('uso, custo e margem', () => {
    const at = (iso: string) => new Date(iso);
    let seq = 0;

    const useResponse = (
      t: string,
      a: string,
      when: string,
      over: Partial<typeof engineUsage.$inferInsert> = {},
    ) =>
      db.insert(engineUsage).values({
        tenantId: t,
        agentId: a,
        modelId: internalModelId,
        messageId: `m-${randomUUID()}`,
        promptTokens: 1000,
        completionTokens: 200,
        estimatedCostUsd: '0.1',
        createdAt: at(when),
        ...over,
      });

    const debit = (
      t: string,
      a: string,
      when: string,
      amount: number,
      refType = 'message',
      wallet: 'TRIAL' | 'PLAN' | 'EXTRA' = 'PLAN',
    ) =>
      db.insert(creditLedger).values({
        tenantId: t,
        wallet,
        type: 'DEBIT',
        amount: -amount,
        agentId: a,
        modelCode: 'openai/mini-teste',
        unitCost: amount,
        refType,
        refId: `r-${seq}`,
        idempotencyKey: `k-${seq++}-${randomUUID()}`,
        createdBy: 'teste',
        createdAt: at(when),
      });

    const usage = (t: string, a: string, qs: string) =>
      get(`/admin/tenants/${t}/agents/${a}/usage?${qs}`);

    it('soma por dia no horário de Brasília e calcula custo, créditos e margem', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      // 02:30 UTC de 3/12 ainda é 3/12 22:30 de 2/12 em Brasília (UTC-3).
      await useResponse(t.id, a.id, '2026-12-03T02:30:00Z');
      await useResponse(t.id, a.id, '2026-12-02T15:00:00Z');
      await useResponse(t.id, a.id, '2026-12-03T15:00:00Z', {
        promptTokens: 500,
        completionTokens: 100,
        estimatedCostUsd: '0.05',
      });
      await debit(t.id, a.id, '2026-12-02T15:00:00Z', 20);
      await debit(t.id, a.id, '2026-12-03T15:00:00Z', 10);

      const res = await usage(t.id, a.id, 'from=2026-12-01&to=2026-12-04').expect(200);
      expect(res.body).toMatchObject({
        measured: true,
        from: '2026-12-01',
        to: '2026-12-04',
        usdBrl: 5,
        creditValueBrl: 0.1,
      });
      expect(res.body.days).toEqual([
        expect.objectContaining({
          date: '2026-12-02',
          responses: 2,
          promptTokens: 2000,
          completionTokens: 400,
          costUsd: 0.2,
          costBrl: 1,
          credits: 20,
          creditsValueBrl: 2,
          marginBrl: 1,
        }),
        expect.objectContaining({
          date: '2026-12-03',
          responses: 1,
          costUsd: 0.05,
          credits: 10,
          marginBrl: 0.75,
        }),
      ]);
      expect(res.body.totals).toMatchObject({
        responses: 3,
        costUsd: 0.25,
        credits: 30,
        marginBrl: 1.75,
      });
    });

    it('separa o teste do agente e não o conta na margem', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      await useResponse(t.id, a.id, '2026-12-02T15:00:00Z');
      await useResponse(t.id, a.id, '2026-12-02T16:00:00Z', {
        source: 'test',
        estimatedCostUsd: '0.3',
      });
      await debit(t.id, a.id, '2026-12-02T15:00:00Z', 4);
      await debit(t.id, a.id, '2026-12-02T16:00:00Z', 9, 'test_message');

      const res = await usage(t.id, a.id, 'from=2026-12-02&to=2026-12-02').expect(200);
      expect(res.body.test).toMatchObject({ responses: 1, costUsd: 0.3, costBrl: 1.5 });
      expect(res.body.totals).toMatchObject({
        responses: 1,
        costUsd: 0.1,
        credits: 4,
        marginBrl: -0.1,
      });
    });

    it('soma o débito de uma resposta dividido em carteiras e ignora lançamentos de outra origem', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      await debit(t.id, a.id, '2026-12-02T15:00:00Z', 3, 'message', 'TRIAL');
      await debit(t.id, a.id, '2026-12-02T15:00:00Z', 2, 'message', 'PLAN');
      await debit(t.id, a.id, '2026-12-02T15:00:00Z', 7, 'reconciliation');
      const res = await usage(t.id, a.id, 'from=2026-12-02&to=2026-12-02').expect(200);
      expect(res.body.totals.credits).toBe(5);
    });

    it('não mistura o uso de outro agente nem o de fora do período', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      const other = await newAgent(t.id, {}, true);
      await useResponse(t.id, other.id, '2026-12-02T15:00:00Z');
      await debit(t.id, other.id, '2026-12-02T15:00:00Z', 50);
      await useResponse(t.id, a.id, '2026-11-20T15:00:00Z');
      const res = await usage(t.id, a.id, 'from=2026-12-01&to=2026-12-04').expect(200);
      expect(res.body.days).toEqual([]);
      expect(res.body.totals.responses).toBe(0);
    });

    const analysis = async (
      t: string,
      a: string,
      when: string,
      over: Partial<typeof responseAnalysis.$inferInsert> = {},
    ) => {
      const [message] = await db
        .insert(conversationMessage)
        .values({
          tenantId: t,
          agentId: a,
          dialogKey: `${t}:chat-${randomUUID()}`,
          role: 'ASSISTANT',
          content: 'Olá!',
        })
        .returning();
      await db.insert(responseAnalysis).values({
        tenantId: t,
        agentId: a,
        assistantMessageId: message!.id,
        requestHash: randomUUID(),
        result: '{}',
        model: 'x/y',
        promptTokens: 1000,
        completionTokens: 100,
        reportedCostUsd: '0.04',
        creditsCharged: 5,
        createdAt: at(when),
        ...over,
      });
    };

    it('análises de resposta: custo informado, créditos do razão e fora dos totais das respostas', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      await analysis(t.id, a.id, '2026-12-02T15:00:00Z');
      await analysis(t.id, a.id, '2026-12-02T16:00:00Z', { partial: true, truncated: true });
      await analysis(t.id, a.id, '2026-12-03T15:00:00Z', { reportedCostUsd: null });
      await debit(t.id, a.id, '2026-12-02T15:00:00Z', 5, 'response_analysis');
      await debit(t.id, a.id, '2026-12-02T16:00:00Z', 5, 'response_analysis');
      // A terceira análise está gravada, mas o razão ainda não tem o débito dela.
      await useResponse(t.id, a.id, '2026-12-02T15:00:00Z');
      await debit(t.id, a.id, '2026-12-02T15:00:00Z', 2);

      const res = await usage(t.id, a.id, 'from=2026-12-01&to=2026-12-04').expect(200);

      expect(res.body.analyses.totals).toMatchObject({
        analyses: 3,
        partial: 1,
        truncated: 1,
        withoutCost: 1,
        promptTokens: 3000,
        completionTokens: 300,
        costUsd: 0.08,
        credits: 10,
      });
      expect(res.body.analyses.days.map((d: { date: string }) => d.date)).toEqual([
        '2026-12-02',
        '2026-12-03',
      ]);
      // As respostas seguem como antes: só o débito `message`.
      expect(res.body.totals).toMatchObject({ responses: 1, credits: 2 });
    });

    it('análises de outro agente, de outro tenant ou fora do período não entram', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      const other = await newAgent(t.id, {}, true);
      const otherTenant = await newTenant();
      const foreign = await newAgent(otherTenant.id, {}, true);
      await analysis(t.id, other.id, '2026-12-02T15:00:00Z');
      await analysis(otherTenant.id, foreign.id, '2026-12-02T15:00:00Z');
      await analysis(t.id, a.id, '2026-11-20T15:00:00Z');
      await debit(t.id, other.id, '2026-12-02T15:00:00Z', 5, 'response_analysis');

      const res = await usage(t.id, a.id, 'from=2026-12-01&to=2026-12-04').expect(200);

      expect(res.body.analyses.days).toEqual([]);
      expect(res.body.analyses.totals).toMatchObject({ analyses: 0, credits: 0 });
    });

    it('agente do GPTMaker: análises zeradas', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id);
      const res = await usage(t.id, a.id, 'from=2026-12-01&to=2026-12-04').expect(200);
      expect(res.body.analyses).toMatchObject({ days: [], totals: { analyses: 0 } });
    });

    it('período sem uso devolve vazio, não erro', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      const res = await usage(t.id, a.id, 'from=2026-12-01&to=2026-12-04').expect(200);
      expect(res.body).toMatchObject({ measured: true, days: [] });
      expect(res.body.totals).toMatchObject({ responses: 0, credits: 0, marginBrl: 0 });
    });

    it('agente do GPTMaker responde sem medição', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id);
      await debit(t.id, a.id, '2026-12-02T15:00:00Z', 5);
      const res = await usage(t.id, a.id, 'from=2026-12-01&to=2026-12-04').expect(200);
      expect(res.body.measured).toBe(false);
      expect(res.body.days).toEqual([]);
      expect(res.body.totals.responses).toBe(0);
    });

    it('sem período usa os últimos 30 dias', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      const res = await usage(t.id, a.id, '').expect(200);
      const days = (Date.parse(res.body.to) - Date.parse(res.body.from)) / 86_400_000 + 1;
      expect(days).toBe(30);
    });

    it.each([['from=2026-12-05&to=2026-12-01'], ['from=2026-01-01&to=2026-12-01'], ['from=ontem']])(
      'recusa o período inválido %s',
      async (qs) => {
        const t = await newTenant();
        const a = await newAgent(t.id, {}, true);
        await usage(t.id, a.id, qs).expect(400);
      },
    );

    it('agente de outro tenant responde 404', async () => {
      const mine = await newTenant();
      const other = await newTenant();
      const foreign = await newAgent(other.id, {}, true);
      await usage(mine.id, foreign.id, '').expect(404);
    });
  });

  describe('chamadas de ferramenta', () => {
    const calls = (tenantId: string, agentId: string, qs = '') =>
      get(`/admin/tenants/${tenantId}/agents/${agentId}/tool-calls${qs ? `?${qs}` : ''}`);

    const record = (
      tenantId: string,
      agentId: string,
      over: Partial<typeof engineToolCall.$inferInsert> = {},
    ) =>
      db.insert(engineToolCall).values({
        tenantId,
        agentId,
        kind: 'bitrix',
        toolName: 'registrar_lead_ab12cd',
        outcome: 'ok',
        durationMs: 150,
        source: 'channel',
        messageId: `msg-${randomUUID()}`,
        ...over,
      });

    it('mostra a chamada com origem, nome, resultado e duração, sem conteúdo do cliente', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      await record(t.id, a.id);

      const res = await calls(t.id, a.id).expect(200);
      expect(res.body.measured).toBe(true);
      expect(res.body.retentionDays).toBe(30);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        kind: 'bitrix',
        toolName: 'registrar_lead_ab12cd',
        outcome: 'ok',
        durationMs: 150,
        source: 'channel',
      });
      expect(Object.keys(res.body.items[0]).sort()).toEqual(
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
      expect(res.body.summary).toEqual([{ kind: 'bitrix', outcome: 'ok', count: 1, avgMs: 150 }]);
    });

    it('filtra por resultado, e o resumo acompanha o filtro', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      await record(t.id, a.id);
      await record(t.id, a.id, { kind: 'api', outcome: 'failed', toolName: 'consultar_ab12cd' });

      const res = await calls(t.id, a.id, 'outcome=failed').expect(200);
      expect(res.body.items.map((i: { kind: string }) => i.kind)).toEqual(['api']);
      expect(res.body.summary).toHaveLength(1);
    });

    it('conversa real e teste vêm rotulados e filtráveis', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      await record(t.id, a.id);
      await record(t.id, a.id, { source: 'test', kind: 'crm', toolName: 'consultar_cliente' });

      const all = await calls(t.id, a.id).expect(200);
      expect(all.body.items.map((i: { source: string }) => i.source).sort()).toEqual([
        'channel',
        'test',
      ]);
      const onlyTest = await calls(t.id, a.id, 'source=test').expect(200);
      expect(onlyTest.body.items).toHaveLength(1);
    });

    it('pagina com cursor sem repetir', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      for (let i = 0; i < 5; i++) await record(t.id, a.id);

      const first = await calls(t.id, a.id, 'limit=2').expect(200);
      expect(first.body.items).toHaveLength(2);
      expect(first.body.nextCursor).toEqual(expect.any(String));
      const second = await calls(
        t.id,
        a.id,
        `limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`,
      ).expect(200);
      const ids = [...first.body.items, ...second.body.items].map((i: { id: string }) => i.id);
      expect(new Set(ids).size).toBe(4);
    });

    it('período sem chamadas devolve vazio, não erro', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      await record(t.id, a.id);
      const res = await calls(t.id, a.id, 'from=2020-01-01&to=2020-01-02').expect(200);
      expect(res.body).toMatchObject({ measured: true, items: [], summary: [], nextCursor: null });
    });

    it('agente do GPTMaker informa que não há registro, sem lista', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id);
      await record(t.id, a.id);
      const res = await calls(t.id, a.id).expect(200);
      expect(res.body).toMatchObject({ measured: false, items: [], summary: [] });
    });

    it('agente de outro tenant, removido ou inexistente responde 404 sem expor dado', async () => {
      const mine = await newTenant();
      const other = await newTenant();
      const foreign = await newAgent(other.id, {}, true);
      await record(other.id, foreign.id);
      const removed = await newAgent(mine.id, { status: 'DELETED' }, true);

      const crossed = await calls(mine.id, foreign.id).expect(404);
      expect(JSON.stringify(crossed.body)).not.toContain('registrar_lead');
      await calls(mine.id, removed.id).expect(404);
      await calls(mine.id, randomUUID()).expect(404);
    });

    it('recusa filtros e período inválidos e ids que não são UUID', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      await calls(t.id, a.id, 'kind=sql').expect(400);
      await calls(t.id, a.id, 'limit=0').expect(400);
      await calls(t.id, a.id, 'from=2026-12-05&to=2026-12-01').expect(400);
      await calls(t.id, 'nao-e-uuid').expect(400);
    });

    it('exige sessão do backoffice', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      await http().get(`/admin/tenants/${t.id}/agents/${a.id}/tool-calls`).set(H).expect(401);
    });

    it('a consulta não grava agent.view', async () => {
      const t = await newTenant();
      const a = await newAgent(t.id, {}, true);
      await record(t.id, a.id);
      await calls(t.id, a.id).expect(200);
      expect(await viewAudits(a.id)).toHaveLength(0);
    });
  });
});
