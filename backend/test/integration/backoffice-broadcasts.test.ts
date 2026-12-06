import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import { and, eq } from 'drizzle-orm';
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
import { BroadcastAdminController } from '../../src/modules/backoffice/broadcast-admin.controller';
import { BroadcastAdminService } from '../../src/modules/backoffice/broadcast-admin.service';
import { BroadcastAudienceService } from '../../src/modules/backoffice/broadcast-audience.service';
import { totpCode } from '../../src/modules/backoffice/credentials';
import { OperatorService } from '../../src/modules/backoffice/operator.service';
import type { BitrixClient } from '../../src/modules/bitrix/bitrix.client';
import { NotificationService } from '../../src/modules/notifications/notification.service';
import { TenantService } from '../../src/modules/tenancy/tenant.service';
import { contextMiddleware } from '../../src/shared/context/context.middleware';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { DB } from '../../src/shared/database/database.module';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { ApiExceptionFilter } from '../../src/shared/http/api-exception.filter';
import { REDIS } from '../../src/shared/redis/redis.module';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { auditLog, broadcast, notificationLog, tenant } = schema;

const H = { 'X-Backoffice': '1' };
const currentStep = () => Math.floor(Date.now() / 30_000);

// Campanhas de notificação do backoffice (spec backoffice-broadcast-notifications).
describe('backoffice: campanhas de notificação', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let pool: Pool;
  let redis: Redis;
  let db: NodePgDatabase<typeof schema>;
  let app: INestApplication;
  let operators: OperatorService;
  let notifications: NotificationService;
  let admin: { id: string; cookie: string };
  let support: { id: string; cookie: string };

  async function signIn(role: 'ADMIN' | 'SUPPORT', name: string) {
    const email = `op-${randomBytes(3).toString('hex')}@empresa.com`;
    const created = await operators.create({ email, name, role });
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

  async function newTenant(overrides: Partial<typeof tenant.$inferInsert> = {}) {
    const code = randomBytes(4).toString('hex');
    const [row] = await db
      .insert(tenant)
      .values({
        installationId: code,
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
        ...overrides,
      })
      .returning();
    return row!;
  }

  const body = (tenantIds: string[], overrides: Record<string, unknown> = {}) => ({
    idempotencyKey: randomUUID(),
    title: 'Ativar o trial',
    messages: { 'pt-BR': 'Ative o seu trial.' },
    tenantIds,
    audienceMode: 'MANUAL',
    ...overrides,
  });

  const send = (payload: unknown, who = admin) =>
    request(app.getHttpServer())
      .post('/admin/notifications/broadcasts')
      .set(H)
      .set('Cookie', who.cookie)
      .send(payload as object);

  const rowsOf = (broadcastId: string) =>
    db.select().from(notificationLog).where(eq(notificationLog.broadcastId, broadcastId));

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
    } as Env;
    notifications = new NotificationService(
      {} as unknown as BitrixClient,
      new TenantService(db),
      db,
      redis,
    );
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminAuthController, BroadcastAdminController],
      providers: [
        AdminAuthService,
        AdminAuthGuard,
        AuditService,
        OperatorService,
        BroadcastAdminService,
        BroadcastAudienceService,
        { provide: NotificationService, useValue: notifications },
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
    await db.delete(auditLog);
    admin = await signIn('ADMIN', 'Op Admin');
    support = await signIn('SUPPORT', 'Op Suporte');
  });

  afterAll(async () => {
    await app?.close();
    redis?.disconnect();
    await pool?.end();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  describe('disparo', () => {
    it('ADMIN dispara: uma linha pendente por portal, resposta com os totais e auditoria', async () => {
      const [a, b] = [await newTenant(), await newTenant()];
      const res = await send(
        body([a.id, b.id], {
          audienceMode: 'FILTER',
          audienceFilter: { trialNotActivated: true, installedAtLeastDays: 1 },
        }),
      ).expect(201);

      expect(res.body).toMatchObject({
        title: 'Ativar o trial',
        tenantCount: 2,
        createdBy: admin.id,
        createdByName: 'Op Admin',
        audienceMode: 'FILTER',
        audienceFilter: { trialNotActivated: true, installedAtLeastDays: 1 },
        totals: { sent: 0, pending: 2, failed: 0 },
      });
      const rows = await rowsOf(res.body.id);
      expect(rows.map((row) => row.tenantId).sort()).toEqual([a.id, b.id].sort());
      expect(rows.every((row) => row.status === 'PENDING' && row.type === 'BROADCAST')).toBe(true);

      const [entry] = await db.select().from(auditLog).where(eq(auditLog.entityId, res.body.id));
      expect(entry).toMatchObject({
        actorId: admin.id,
        action: 'broadcast.sent',
        entityType: 'broadcast',
        after: { tenantCount: 2, messages: { 'pt-BR': 'Ative o seu trial.' } },
      });
    });

    it('operador sem papel ADMIN é recusado e nada é enfileirado', async () => {
      const t = await newTenant();
      const payload = body([t.id]);
      await send(payload, support).expect(403);

      expect(
        await db
          .select()
          .from(broadcast)
          .where(eq(broadcast.idempotencyKey, payload.idempotencyKey)),
      ).toEqual([]);
      expect(
        await db.select().from(notificationLog).where(eq(notificationLog.tenantId, t.id)),
      ).toEqual([]);
    });

    it('portal desinstalado: recusa, identifica o portal e não grava nada', async () => {
      const ok = await newTenant();
      const gone = await newTenant({ status: 'UNINSTALLED' });
      const payload = body([ok.id, gone.id]);
      const res = await send(payload).expect(422);

      expect(res.body.error.code).toBe('BROADCAST_INVALID_TENANTS');
      expect(res.body.error.message).toContain(gone.domain);
      expect(res.body.error.details.uninstalled).toEqual([{ id: gone.id, domain: gone.domain }]);
      expect(
        await db
          .select()
          .from(broadcast)
          .where(eq(broadcast.idempotencyKey, payload.idempotencyKey)),
      ).toEqual([]);
      expect(
        await db.select().from(notificationLog).where(eq(notificationLog.tenantId, ok.id)),
      ).toEqual([]);
    });

    it('portal inexistente: recusa', async () => {
      const res = await send(body([randomUUID()])).expect(422);
      expect(res.body.error.code).toBe('BROADCAST_INVALID_TENANTS');
    });

    it('portal suspenso pode ser escolhido à mão', async () => {
      const suspenso = await newTenant({ status: 'SUSPENDED' });
      const res = await send(body([suspenso.id])).expect(201);
      expect(res.body.tenantCount).toBe(1);
    });

    it('duplo clique com a mesma chave: uma campanha, uma linha por portal, uma auditoria', async () => {
      const [a, b] = [await newTenant(), await newTenant()];
      const payload = body([a.id, b.id]);
      const first = await send(payload).expect(201);
      const second = await send(payload).expect(201);

      expect(second.body.id).toBe(first.body.id);
      expect(await rowsOf(first.body.id)).toHaveLength(2);
      expect(
        await db
          .select()
          .from(broadcast)
          .where(eq(broadcast.idempotencyKey, payload.idempotencyKey)),
      ).toHaveLength(1);
      expect(
        await db.select().from(auditLog).where(eq(auditLog.entityId, first.body.id)),
      ).toHaveLength(1);
    });

    it('auditoria que falhou depois de enfileirar é reparada no reenvio, uma única vez', async () => {
      const t = await newTenant();
      const payload = body([t.id]);
      // Simula o 500 após o commit: a campanha existe e saiu pela fila, mas sem `broadcast.sent`.
      const { broadcast: orphan } = await notifications.enqueueBroadcast({
        idempotencyKey: payload.idempotencyKey,
        title: payload.title,
        messages: payload.messages,
        audienceMode: 'MANUAL',
        tenantIds: payload.tenantIds,
        createdBy: admin.id,
      });
      const entries = () =>
        db
          .select()
          .from(auditLog)
          .where(and(eq(auditLog.action, 'broadcast.sent'), eq(auditLog.entityId, orphan.id)));
      expect(await entries()).toEqual([]);

      const res = await send(payload).expect(201);
      expect(res.body.id).toBe(orphan.id);
      expect(await entries()).toHaveLength(1);
      expect((await entries())[0]).toMatchObject({ actorId: admin.id, after: { tenantCount: 1 } });

      await send(payload).expect(201);
      expect(await entries()).toHaveLength(1);
      expect(await rowsOf(orphan.id)).toHaveLength(1);
    });

    it('validação: sem texto em pt-BR, sem portais e acima de 500 portais', async () => {
      const t = await newTenant();
      await send(body([t.id], { messages: { en: 'Hello' } })).expect(400);
      await send(body([])).expect(400);
      await send(body(Array.from({ length: 501 }, () => randomUUID()))).expect(400);
    });

    it('a pré-visualização é aberta a todos os operadores e não gera auditoria genérica', async () => {
      await newTenant();
      const res = await request(app.getHttpServer())
        .post('/admin/notifications/audience/preview')
        .set(H)
        .set('Cookie', support.cookie)
        .send({ filter: { trialNotActivated: true } })
        .expect(200);
      expect(res.body.total).toBeGreaterThanOrEqual(1);

      await new Promise((resolve) => setTimeout(resolve, 100));
      const generic = await db
        .select()
        .from(auditLog)
        .where(eq(auditLog.entityType, 'http_request'));
      expect(generic).toEqual([]);
    });
  });

  describe('histórico', () => {
    it('lista com os totais por situação e mostra o detalhe por portal com o motivo da falha', async () => {
      const [a, b, c] = [await newTenant(), await newTenant(), await newTenant()];
      const created = await send(body([a.id, b.id, c.id])).expect(201);
      await db
        .update(notificationLog)
        .set({ status: 'SENT', sentAt: new Date(), attempts: 1 })
        .where(eq(notificationLog.tenantId, a.id));
      await db
        .update(notificationLog)
        .set({ status: 'FAILED', attempts: 3, lastError: 'nenhum destinatário ativo' })
        .where(eq(notificationLog.tenantId, b.id));

      const list = await request(app.getHttpServer())
        .get('/admin/notifications/broadcasts')
        .set('Cookie', support.cookie)
        .expect(200);
      expect(list.body.find((item: { id: string }) => item.id === created.body.id)).toMatchObject({
        tenantCount: 3,
        createdByName: 'Op Admin',
        totals: { sent: 1, pending: 1, failed: 1 },
      });

      const detail = await request(app.getHttpServer())
        .get(`/admin/notifications/broadcasts/${created.body.id}`)
        .set('Cookie', support.cookie)
        .expect(200);
      const byTenant = new Map(
        detail.body.tenants.map((row: { tenantId: string }) => [row.tenantId, row]),
      );
      expect(byTenant.get(a.id)).toMatchObject({
        status: 'SENT',
        attempts: 1,
        domain: a.domain,
        sentAt: expect.any(String),
      });
      expect(byTenant.get(b.id)).toMatchObject({
        status: 'FAILED',
        attempts: 3,
        lastError: 'nenhum destinatário ativo',
        sentAt: null,
      });
      expect(byTenant.get(c.id)).toMatchObject({ status: 'PENDING', lastError: null });
    });

    it('o detalhe mostra a lista efetivamente enfileirada, não o filtro de partida', async () => {
      const [a, b] = [await newTenant(), await newTenant()];
      const created = await send(
        body([a.id], { audienceMode: 'FILTER', audienceFilter: { trialNotActivated: true } }),
      ).expect(201);
      const detail = await request(app.getHttpServer())
        .get(`/admin/notifications/broadcasts/${created.body.id}`)
        .set('Cookie', admin.cookie)
        .expect(200);

      expect(detail.body.tenants.map((row: { tenantId: string }) => row.tenantId)).toEqual([a.id]);
      expect(detail.body.tenants.map((row: { tenantId: string }) => row.tenantId)).not.toContain(
        b.id,
      );
    });

    it('campanha inexistente: 404', async () => {
      const res = await request(app.getHttpServer())
        .get(`/admin/notifications/broadcasts/${randomUUID()}`)
        .set('Cookie', admin.cookie)
        .expect(404);
      expect(res.body.error.code).toBe('BROADCAST_NOT_FOUND');
    });
  });
});
