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
import { AuditService } from '../../src/modules/backoffice/audit.service';
import { totpCode } from '../../src/modules/backoffice/credentials';
import { ModelsAdminController } from '../../src/modules/backoffice/models-admin.controller';
import { ModelsAdminService } from '../../src/modules/backoffice/models-admin.service';
import { OperatorService } from '../../src/modules/backoffice/operator.service';
import { GptMakerClient } from '../../src/modules/gptmaker/gptmaker.client';
import { InternalModelService } from '../../src/modules/models/internal-model.service';
import { ModelCatalogService } from '../../src/modules/models/model-catalog.service';
import { OpenRouterCatalogService } from '../../src/modules/models/openrouter/openrouter-catalog.service';
import { PricingSettingsService } from '../../src/modules/models/pricing-settings.service';
import { ModelCostInsights } from '../../src/modules/reconciliation/model-cost-insights';
import { contextMiddleware } from '../../src/shared/context/context.middleware';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { DB } from '../../src/shared/database/database.module';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { ApiExceptionFilter } from '../../src/shared/http/api-exception.filter';
import { REDIS } from '../../src/shared/redis/redis.module';
import { catalogModel, FakeOpenRouterCatalog } from '../support/openrouter';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const H = { 'X-Backoffice': '1' };
const currentStep = () => Math.floor(Date.now() / 30_000);
const MINI = 'openai/gpt-4.1-mini';

const settings = {
  creditValueBrl: 0.0788,
  usdBrl: 5.5,
  marginPct: 100,
  avgInputTokens: 3000,
  avgOutputTokens: 500,
};

// Rotas de modelos internos (OpenRouter) no backoffice (spec openrouter-models).
describe('backoffice: modelos internos (rotas HTTP)', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let pool: Pool;
  let redis: Redis;
  let db: NodePgDatabase<typeof schema>;
  let app: INestApplication;
  let operators: OperatorService;
  let openrouter: FakeOpenRouterCatalog;
  let admin: { id: string; cookie: string };
  let support: { id: string; cookie: string };

  async function signIn(role: 'ADMIN' | 'SUPPORT') {
    const email = `op-${randomBytes(3).toString('hex')}@empresa.com`;
    const created = await operators.create({ email, name: `Op ${role}`, role });
    const first = await request(app.getHttpServer())
      .post('/admin/auth/login')
      .set(H)
      .send({ email, password: created.temporaryPassword })
      .expect(200);
    const second = await request(app.getHttpServer())
      .post('/admin/auth/totp')
      .set(H)
      .send({ challenge: first.body.challenge, code: totpCode(first.body.secret, currentStep()) })
      .expect(200);
    return {
      id: created.operator.id,
      cookie: String(second.headers['set-cookie']).split(';')[0]!,
    };
  }

  const http = () => request(app.getHttpServer());

  async function newTenant() {
    const code = randomBytes(4).toString('hex');
    const [row] = await db
      .insert(schema.tenant)
      .values({
        installationId: code,
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
      })
      .returning();
    return row!;
  }

  const createInternal = (cookie = admin.cookie, body: object = {}) =>
    http()
      .post('/admin/models/internal')
      .set(H)
      .set('Cookie', cookie)
      .send({ openrouterModelId: MINI, displayName: 'Mini', creditsPerResponse: 2, ...body });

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
    openrouter = new FakeOpenRouterCatalog();
    const env = {
      BACKOFFICE_SESSION_IDLE_MINUTES: 120,
      BACKOFFICE_SESSION_MAX_HOURS: 12,
      BACKOFFICE_TRUSTED_DEVICE_DAYS: 30,
      BACKOFFICE_COOKIE_SECURE: false,
      BACKOFFICE_TOTP_ISSUER: 'ThinkFlow AI Backoffice',
      RECONCILIATION_TIMEZONE: 'America/Sao_Paulo',
    } as Env;
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminAuthController, ModelsAdminController],
      providers: [
        AdminAuthService,
        AdminAuthGuard,
        AuditService,
        OperatorService,
        ModelCatalogService,
        InternalModelService,
        PricingSettingsService,
        ModelCostInsights,
        ModelsAdminService,
        { provide: GptMakerClient, useValue: { updateAgentSettings: async () => undefined } },
        { provide: OpenRouterCatalogService, useValue: openrouter },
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
  }, 120_000);

  beforeEach(async () => {
    await redis.flushall();
    openrouter.down = false;
    openrouter.models = [catalogModel(MINI), catalogModel('openrouter/auto', null)];
    await db.delete(schema.aiModelTenantAccess);
    await db.delete(schema.aiModelCostHistory);
    await db.delete(schema.aiModel);
    await db.delete(schema.auditLog);
    admin = await signIn('ADMIN');
    support = await signIn('SUPPORT');
  });

  afterAll(async () => {
    await app?.close();
    redis?.disconnect();
    await pool?.end();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  describe('sem sessão de operador', () => {
    it.each([
      ['GET', '/admin/models/openrouter/catalog'],
      ['GET', '/admin/models/pricing-settings'],
      ['PUT', '/admin/models/pricing-settings'],
      ['POST', '/admin/models/internal'],
      ['POST', `/admin/models/${randomUUID()}/refresh-price`],
      ['GET', `/admin/models/${randomUUID()}/tenants`],
      ['PUT', `/admin/models/${randomUUID()}/tenants`],
    ])('%s %s recusa com 401', async (method, path) => {
      const res = await http()
        [method.toLowerCase() as 'get' | 'put' | 'post'](path)
        .set(H)
        .send({});
      expect(res.status).toBe(401);
    });

    it('não revela se um modelo restrito existe', async () => {
      const model = (await createInternal().expect(201)).body;
      const real = await http().get(`/admin/models/${model.id}/tenants`).set(H);
      const fake = await http().get(`/admin/models/${randomUUID()}/tenants`).set(H);
      expect(real.status).toBe(fake.status);
      expect(real.body).toEqual(fake.body);
    });
  });

  describe('catálogo do OpenRouter', () => {
    it('operador de consulta (SUPPORT) lê o catálogo com preço e sugestão', async () => {
      const res = await http()
        .get('/admin/models/openrouter/catalog')
        .set('Cookie', support.cookie)
        .expect(200);

      expect(res.body.stale).toBe(false);
      const mini = res.body.items.find((i: { id: string }) => i.id === MINI);
      expect(mini).toMatchObject({ available: true, registered: false });
      expect(mini.suggestion.credits).toBeGreaterThanOrEqual(1);
      expect(res.body.items.find((i: { id: string }) => i.id === 'openrouter/auto')).toMatchObject({
        available: false,
        suggestion: null,
      });
    });

    it('com o OpenRouter fora do ar responde 503 claro e a listagem de modelos segue', async () => {
      openrouter.down = true;
      const res = await http()
        .get('/admin/models/openrouter/catalog')
        .set('Cookie', admin.cookie)
        .expect(503);
      expect(res.body.error.code).toBe('OPENROUTER_CATALOG_UNAVAILABLE');
      await http().get('/admin/models').set('Cookie', admin.cookie).expect(200);
    });
  });

  describe('cadastro de modelo interno', () => {
    it('SUPPORT não cadastra (403)', async () => {
      await createInternal(support.cookie).expect(403);
    });

    it('ADMIN cadastra e o preço vem do catálogo, não do corpo', async () => {
      const res = await createInternal(admin.cookie, {
        pricePromptUsd: 999,
        priceCompletionUsd: 999,
      }).expect(201);

      expect(res.body).toMatchObject({ provider: 'openrouter', code: MINI, isDefault: false });
      expect(Number(res.body.pricePromptUsd)).toBe(0.0000004);

      const list = await http().get('/admin/models').set('Cookie', admin.cookie).expect(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0]).toMatchObject({
        provider: 'openrouter',
        openrouterModelId: MINI,
        priceDrift: null,
        priceSnapshot: { pricePromptUsd: 0.0000004 },
      });
    });

    it.each([
      ['créditos zero', { creditsPerResponse: 0 }],
      ['id sem o formato provedor/modelo', { openrouterModelId: 'gpt-4' }],
      ['nome vazio', { displayName: '' }],
    ])('corpo inválido (%s) recusa com 400', async (_nome, body) => {
      await createInternal(admin.cookie, body).expect(400);
    });

    it('duplicado devolve 409 e modelo sem preço devolve 422', async () => {
      await createInternal().expect(201);
      const dup = await createInternal().expect(409);
      expect(dup.body.error.code).toBe('MODEL_ALREADY_REGISTERED');

      const noPrice = await createInternal(admin.cookie, {
        openrouterModelId: 'openrouter/auto',
      }).expect(422);
      expect(noPrice.body.error.code).toBe('OPENROUTER_MODEL_UNAVAILABLE');
    });

    it('exige o cabeçalho de backoffice nas escritas', async () => {
      await http()
        .post('/admin/models/internal')
        .set('Cookie', admin.cookie)
        .send({ openrouterModelId: MINI, displayName: 'Mini', creditsPerResponse: 2 })
        .expect(403);
    });
  });

  describe('divergência e reajuste de preço', () => {
    it('avisa a divergência na listagem e o reajuste a resolve', async () => {
      const model = (await createInternal().expect(201)).body;
      openrouter.models = [catalogModel(MINI, { prompt: 15, completion: 75 })];

      const drifted = await http().get('/admin/models').set('Cookie', admin.cookie).expect(200);
      expect(drifted.body[0].priceDrift).toMatchObject({ currentPromptUsd: 15 / 1_000_000 });
      expect(drifted.body[0].creditsPerResponse).toBe(2);

      await http()
        .post(`/admin/models/${model.id}/refresh-price`)
        .set(H)
        .set('Cookie', support.cookie)
        .send({})
        .expect(403);
      await http()
        .post(`/admin/models/${model.id}/refresh-price`)
        .set(H)
        .set('Cookie', admin.cookie)
        .send({ creditsPerResponse: 9 })
        .expect(200);

      const after = await http().get('/admin/models').set('Cookie', admin.cookie).expect(200);
      expect(after.body[0]).toMatchObject({ priceDrift: null, creditsPerResponse: 9 });
    });
  });

  describe('liberação por portal', () => {
    it('SUPPORT consulta; só ADMIN altera; a lista e a auditoria refletem a mudança', async () => {
      const model = (await createInternal().expect(201)).body;
      const t = await newTenant();
      const body = { restrictToTenants: true, tenantIds: [t.id] };

      await http()
        .put(`/admin/models/${model.id}/tenants`)
        .set(H)
        .set('Cookie', support.cookie)
        .send(body)
        .expect(403);
      const res = await http()
        .put(`/admin/models/${model.id}/tenants`)
        .set(H)
        .set('Cookie', admin.cookie)
        .send(body)
        .expect(200);
      expect(res.body).toMatchObject({ restrictToTenants: true, tenants: [{ id: t.id }] });

      const read = await http()
        .get(`/admin/models/${model.id}/tenants`)
        .set('Cookie', support.cookie)
        .expect(200);
      expect(read.body.tenants).toHaveLength(1);

      const [entry] = await db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.action, 'model.tenant_access_changed'));
      expect(entry).toMatchObject({
        actorId: admin.id,
        entityId: model.id,
        after: { restrictToTenants: true, addedTenantIds: [t.id], removedTenantIds: [] },
      });
    });

    it('portal inexistente recusa com 422 e id que não é uuid com 400', async () => {
      const model = (await createInternal().expect(201)).body;
      const unknown = await http()
        .put(`/admin/models/${model.id}/tenants`)
        .set(H)
        .set('Cookie', admin.cookie)
        .send({ restrictToTenants: true, tenantIds: [randomUUID()] })
        .expect(422);
      expect(unknown.body.error.code).toBe('TENANT_NOT_FOUND');
      await http()
        .put(`/admin/models/${model.id}/tenants`)
        .set(H)
        .set('Cookie', admin.cookie)
        .send({ restrictToTenants: true, tenantIds: ['abc'] })
        .expect(400);
    });
  });

  describe('parâmetros de preço', () => {
    it('SUPPORT lê, só ADMIN altera, valor inválido recusa e a alteração é auditada', async () => {
      const read = await http()
        .get('/admin/models/pricing-settings')
        .set('Cookie', support.cookie)
        .expect(200);
      expect(read.body).toMatchObject({ creditValueBrl: 0.0788, updatedBy: null });

      await http()
        .put('/admin/models/pricing-settings')
        .set(H)
        .set('Cookie', support.cookie)
        .send(settings)
        .expect(403);
      await http()
        .put('/admin/models/pricing-settings')
        .set(H)
        .set('Cookie', admin.cookie)
        .send({ ...settings, usdBrl: 0 })
        .expect(400);

      const res = await http()
        .put('/admin/models/pricing-settings')
        .set(H)
        .set('Cookie', admin.cookie)
        .send({ ...settings, usdBrl: 6.1, marginPct: 150 })
        .expect(200);
      expect(res.body).toMatchObject({ usdBrl: 6.1, marginPct: 150, updatedBy: 'Op ADMIN' });

      const [entry] = await db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.action, 'pricing_settings.updated'));
      expect(entry).toMatchObject({ after: { usdBrl: 6.1, marginPct: 150 } });
    });
  });

  describe('modelo inicial de agente novo', () => {
    it('só ADMIN marca e desmarca; a lista e a auditoria refletem; o padrão não muda', async () => {
      const model = (await createInternal().expect(201)).body;

      await http()
        .post(`/admin/models/${model.id}/initial`)
        .set(H)
        .set('Cookie', support.cookie)
        .expect(403);
      const res = await http()
        .post(`/admin/models/${model.id}/initial`)
        .set(H)
        .set('Cookie', admin.cookie)
        .expect(200);
      expect(res.body).toMatchObject({ id: model.id, isDefaultForNewAgents: true });

      const list = await http().get('/admin/models').set('Cookie', admin.cookie).expect(200);
      expect(list.body[0]).toMatchObject({ isDefaultForNewAgents: true, isDefault: false });
      const [set] = await db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.action, 'model.initial_set'));
      expect(set).toMatchObject({ actorId: admin.id, entityId: model.id });

      await http().delete('/admin/models/initial').set(H).set('Cookie', support.cookie).expect(403);
      await http().delete('/admin/models/initial').set(H).set('Cookie', admin.cookie).expect(204);

      const after = await http().get('/admin/models').set('Cookie', admin.cookie).expect(200);
      expect(after.body[0]).toMatchObject({ isDefaultForNewAgents: false });
      const [cleared] = await db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.action, 'model.initial_cleared'));
      expect(cleared).toMatchObject({ actorId: admin.id, entityId: model.id });
    });

    it('o marcado não pode ser desativado nem removido (409) e desmarcar sem marca não audita', async () => {
      const model = (await createInternal().expect(201)).body;
      await http()
        .post(`/admin/models/${model.id}/initial`)
        .set(H)
        .set('Cookie', admin.cookie)
        .expect(200);

      const deactivate = await http()
        .post(`/admin/models/${model.id}/deactivate`)
        .set(H)
        .set('Cookie', admin.cookie)
        .expect(409);
      expect(deactivate.body.error.code).toBe('MODEL_IS_INITIAL');
      const remove = await http()
        .post(`/admin/models/${model.id}/remove`)
        .set(H)
        .set('Cookie', admin.cookie)
        .send({})
        .expect(409);
      expect(remove.body.error.code).toBe('MODEL_IS_INITIAL');

      await http().delete('/admin/models/initial').set(H).set('Cookie', admin.cookie).expect(204);
      await http().delete('/admin/models/initial').set(H).set('Cookie', admin.cookie).expect(204);
      const cleared = await db
        .select()
        .from(schema.auditLog)
        .where(eq(schema.auditLog.action, 'model.initial_cleared'));
      expect(cleared).toHaveLength(1);
    });

    it('modelo inexistente recusa com 404 e id que não é uuid com 400', async () => {
      await http()
        .post(`/admin/models/${'00000000-0000-4000-8000-000000000000'}/initial`)
        .set(H)
        .set('Cookie', admin.cookie)
        .expect(404);
      await http().post('/admin/models/abc/initial').set(H).set('Cookie', admin.cookie).expect(400);
    });
  });
});
