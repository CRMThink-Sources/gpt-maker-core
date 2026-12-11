import { randomBytes } from 'node:crypto';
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
import { NotificationRulesAdminController } from '../../src/modules/backoffice/notification-rules-admin.controller';
import { NotificationRulesAdminService } from '../../src/modules/backoffice/notification-rules-admin.service';
import { OperatorService } from '../../src/modules/backoffice/operator.service';
import { AutomaticNotificationsService } from '../../src/modules/notifications/automatic-notifications.service';
import { NotificationRuleRepository } from '../../src/modules/notifications/notification-rule.repository';
import { contextMiddleware } from '../../src/shared/context/context.middleware';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { DB } from '../../src/shared/database/database.module';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { ApiExceptionFilter } from '../../src/shared/http/api-exception.filter';
import { REDIS } from '../../src/shared/redis/redis.module';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const H = { 'X-Backoffice': '1' };
const currentStep = () => Math.floor(Date.now() / 30_000);

const { auditLog, notificationRule, notificationRuleTenantOverride, tenant } = schema;

// Perfis das regras de aviso automático (spec automatic-notifications, "Perfil para alterar as regras").
describe('backoffice: regras de aviso automático por HTTP', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let pool: Pool;
  let redis: Redis;
  let db: NodePgDatabase<typeof schema>;
  let app: INestApplication;
  let operators: OperatorService;
  let admin: string;
  let support: string;

  const http = () => request(app.getHttpServer());
  const as = (cookie: string) => ({ Cookie: cookie, ...H });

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
    return String(second.headers['set-cookie']).split(';')[0]!;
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

  const body = (days: number, text = 'Vence em {{dias}}') => ({
    type: 'INVOICE_DUE',
    days,
    messages: { 'pt-BR': text },
  });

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
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminAuthController, NotificationRulesAdminController],
      providers: [
        AdminAuthService,
        AdminAuthGuard,
        AuditService,
        OperatorService,
        NotificationRuleRepository,
        NotificationRulesAdminService,
        // A prévia só conta portais elegíveis; o envio não é exercitado aqui.
        {
          provide: AutomaticNotificationsService,
          useFactory: (rules: NotificationRuleRepository) =>
            new AutomaticNotificationsService(rules, { notify: async () => true } as never),
          inject: [NotificationRuleRepository],
        },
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
    await db.delete(notificationRule);
    admin = await signIn('ADMIN');
    support = await signIn('SUPPORT');
    await db.delete(auditLog);
  });

  afterAll(async () => {
    await app?.close();
    redis?.disconnect();
    await pool?.end();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  it('sem sessão, nenhuma rota responde', async () => {
    await http().get('/admin/notification-rules').set(H).expect(401);
    await http().post('/admin/notification-rules').set(H).send(body(5)).expect(401);
  });

  it('suporte consulta as regras e o estado por portal', async () => {
    const alvo = await newTenant();
    await http().post('/admin/notification-rules').set(as(admin)).send(body(5)).expect(201);

    const lista = await http().get('/admin/notification-rules').set(as(support)).expect(200);
    expect(lista.body).toHaveLength(1);
    const porPortal = await http()
      .get(`/admin/tenants/${alvo.id}/notification-rules`)
      .set(as(support))
      .expect(200);
    expect(porPortal.body[0].state).toBe('ACTIVE');
    await http()
      .get('/admin/notification-rules/preview?type=TRIAL_ACTIVATION&days=1')
      .set(as(support))
      .expect(200);
  });

  it('suporte não cria, edita, exclui nem liga/desliga por portal: 403 e nada muda', async () => {
    const alvo = await newTenant();
    const criada = await http()
      .post('/admin/notification-rules')
      .set(as(admin))
      .send(body(5))
      .expect(201);
    const id = criada.body.id as string;

    await http().post('/admin/notification-rules').set(as(support)).send(body(2)).expect(403);
    await http()
      .put(`/admin/notification-rules/${id}`)
      .set(as(support))
      .send({ days: 9, enabled: false, messages: { 'pt-BR': 'x' } })
      .expect(403);
    await http().delete(`/admin/notification-rules/${id}`).set(as(support)).expect(403);
    await http()
      .put(`/admin/tenants/${alvo.id}/notification-rules/${id}`)
      .set(as(support))
      .send({ enabled: false })
      .expect(403);

    const regras = await db.select().from(notificationRule);
    expect(regras).toHaveLength(1);
    expect(regras[0]).toMatchObject({ days: 5, enabled: true });
    expect(await db.select().from(notificationRuleTenantOverride)).toHaveLength(0);
  });

  it('administrador cria, edita, desliga num portal e exclui; a auditoria não leva o texto', async () => {
    const alvo = await newTenant();
    const criada = await http()
      .post('/admin/notification-rules')
      .set(as(admin))
      .send(body(5, 'texto reservado {{dias}}'))
      .expect(201);
    const id = criada.body.id as string;

    await http()
      .put(`/admin/notification-rules/${id}`)
      .set(as(admin))
      .send({ days: 4, enabled: true, messages: { 'pt-BR': 'outro reservado' } })
      .expect(200);
    const override = await http()
      .put(`/admin/tenants/${alvo.id}/notification-rules/${id}`)
      .set(as(admin))
      .send({ enabled: false })
      .expect(200);
    expect(override.body[0].state).toBe('DISABLED_TENANT');
    await http().delete(`/admin/notification-rules/${id}`).set(as(admin)).expect(204);

    const entries = await db.select().from(auditLog).where(eq(auditLog.actorType, 'OPERATOR'));
    expect(entries.map((e) => e.action).sort()).toEqual([
      'notification_rule.create',
      'notification_rule.delete',
      'notification_rule.tenant_override',
      'notification_rule.update',
    ]);
    expect(JSON.stringify(entries)).not.toContain('reservado');
  });

  it('vencimento com 0 dia é recusado (nunca alcançaria ninguém); o trial aceita 0', async () => {
    await http().post('/admin/notification-rules').set(as(admin)).send(body(0)).expect(400);
    await http()
      .post('/admin/notification-rules')
      .set(as(admin))
      .send({ type: 'TRIAL_ACTIVATION', days: 0, messages: { 'pt-BR': 'Ative {{portal}}' } })
      .expect(201);
    const criada = await http()
      .post('/admin/notification-rules')
      .set(as(admin))
      .send(body(4))
      .expect(201);
    await http()
      .put(`/admin/notification-rules/${criada.body.id}`)
      .set(as(admin))
      .send({ days: 0, enabled: true, messages: { 'pt-BR': 'x' } })
      .expect(400);
  });

  it('duas criações simultâneas com os mesmos dias: uma passa e a outra é conflito, nunca 500', async () => {
    const respostas = await Promise.all(
      [1, 2, 3, 4].map(() => http().post('/admin/notification-rules').set(as(admin)).send(body(6))),
    );
    const status = respostas.map((r) => r.status).sort();
    expect(status.filter((s) => s === 201)).toHaveLength(1);
    expect(status.filter((s) => s === 409)).toHaveLength(3);
  });

  it('valida o corpo: marcador desconhecido e dias repetidos são recusados', async () => {
    await http().post('/admin/notification-rules').set(as(admin)).send(body(5)).expect(201);
    await http()
      .post('/admin/notification-rules')
      .set(as(admin))
      .send(body(3, 'Oi {{foo}}'))
      .expect(400);
    const repetida = await http()
      .post('/admin/notification-rules')
      .set(as(admin))
      .send(body(5))
      .expect(409);
    expect(repetida.body.error.code).toBe('NOTIFICATION_RULE_DUPLICATE');
  });
});
