import { randomBytes, randomUUID } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { and, eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditService } from '../../src/modules/backoffice/audit.service';
import { NotificationRulesAdminService } from '../../src/modules/backoffice/notification-rules-admin.service';
import { AutomaticNotificationsService } from '../../src/modules/notifications/automatic-notifications.service';
import { NotificationRuleRepository } from '../../src/modules/notifications/notification-rule.repository';
import { NotificationService } from '../../src/modules/notifications/notification.service';
import { TenantService } from '../../src/modules/tenancy/tenant.service';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { DomainError } from '../../src/shared/http/api-exception.filter';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { auditLog, notificationRule, tenant } = schema;

// Regras de aviso automático no backoffice (spec automatic-notifications).
describe('backoffice: regras de aviso automático', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let service: NotificationRulesAdminService;
  let automatic: AutomaticNotificationsService;

  const create = (days: number, extra: Record<string, unknown> = {}) =>
    service.create(
      {
        type: 'INVOICE_DUE',
        days,
        messages: { 'pt-BR': 'Vence em {{dias}}' },
        enabled: true,
        ...extra,
      },
      'op-1',
    );

  async function newTenant() {
    const code = randomBytes(4).toString('hex');
    const [row] = await db
      .insert(tenant)
      .values({
        installationId: code,
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
        installedAt: new Date(Date.now() - 5 * 86_400_000),
      })
      .returning();
    return row!;
  }

  const audits = (action: string) => db.select().from(auditLog).where(eq(auditLog.action, action));

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    const rules = new NotificationRuleRepository(db as never);
    const notifications = new NotificationService(
      {} as never,
      new TenantService(db as never),
      db as never,
      {} as never,
    );
    automatic = new AutomaticNotificationsService(rules, notifications);
    service = new NotificationRulesAdminService(
      rules,
      automatic,
      new AuditService(db as never),
      db as never,
    );
  });

  beforeEach(async () => {
    await db.delete(notificationRule);
  });

  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  it('cria o segundo aviso de vencimento ao lado do primeiro', async () => {
    await create(5);
    await create(1);
    expect((await service.list()).map((r) => [r.days, r.enabled])).toEqual([
      [1, true],
      [5, true],
    ]);
  });

  it('recusa dias repetidos no mesmo tipo, mas aceita em tipos diferentes', async () => {
    await create(5);
    await expect(create(5)).rejects.toMatchObject({ code: 'NOTIFICATION_RULE_DUPLICATE' });
    await expect(create(5, { type: 'TRIAL_ACTIVATION' })).resolves.toMatchObject({ days: 5 });
  });

  it('edita dias, texto e estado; a edição respeita os marcadores do tipo salvo', async () => {
    const rule = await create(5);
    const edited = await service.update(
      rule.id,
      { days: 4, enabled: false, messages: { 'pt-BR': 'Faltam {{dias}}', en: 'Due {{data}}' } },
      'op-1',
    );
    expect(edited).toMatchObject({ days: 4, enabled: false });
    expect(edited.messages.en).toBe('Due {{data}}');

    const trial = await create(2, { type: 'TRIAL_ACTIVATION', messages: { 'pt-BR': 'ok' } });
    await expect(
      service.update(
        trial.id,
        { days: 2, enabled: true, messages: { 'pt-BR': '{{data}}' } },
        'op-1',
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('editar para dias de outra regra do tipo é recusado; manter os próprios dias é aceito', async () => {
    await create(5);
    const outra = await create(1);
    const msgs = { 'pt-BR': 'x' };
    await expect(
      service.update(outra.id, { days: 5, enabled: true, messages: msgs }, 'op-1'),
    ).rejects.toMatchObject({ code: 'NOTIFICATION_RULE_DUPLICATE' });
    await expect(
      service.update(outra.id, { days: 1, enabled: false, messages: msgs }, 'op-1'),
    ).resolves.toMatchObject({ enabled: false });
  });

  it('regra inexistente responde 404', async () => {
    await expect(service.remove(randomUUID(), 'op-1')).rejects.toBeInstanceOf(DomainError);
    await expect(service.remove(randomUUID(), 'op-1')).rejects.toMatchObject({
      code: 'NOTIFICATION_RULE_NOT_FOUND',
    });
  });

  it('audita criar, editar e excluir sem o texto do aviso', async () => {
    const rule = await create(5, { messages: { 'pt-BR': 'texto secreto {{dias}}' } });
    await service.update(
      rule.id,
      { days: 5, enabled: true, messages: { 'pt-BR': 'outro texto' } },
      'op-1',
    );
    await service.remove(rule.id, 'op-1');

    const entries = [
      ...(await audits('notification_rule.create')),
      ...(await audits('notification_rule.update')),
      ...(await audits('notification_rule.delete')),
    ].filter((e) => e.entityId === rule.id);
    expect(entries).toHaveLength(3);
    expect(entries.every((e) => e.actorId === 'op-1')).toBe(true);
    const serialized = JSON.stringify(entries.map((e) => [e.before, e.after]));
    expect(serialized).not.toContain('texto secreto');
    expect(serialized).not.toContain('outro texto');
    expect(entries.find((e) => e.action === 'notification_rule.update')?.after).toMatchObject({
      textChanged: true,
    });
  });

  it('prévia conta os portais que a regra alcançaria agora, sem criar nada', async () => {
    const antes = (await service.preview({ type: 'TRIAL_ACTIVATION', days: 1 })).eligibleTenants;
    await newTenant();
    await newTenant();
    const depois = (await service.preview({ type: 'TRIAL_ACTIVATION', days: 1 })).eligibleTenants;
    expect(depois - antes).toBe(2);
    expect(await service.list()).toHaveLength(0);
  });

  describe('por portal', () => {
    it('mostra o estado efetivo: ativa, desligada no portal e desligada globalmente', async () => {
      const alvo = await newTenant();
      const ativa = await create(5);
      const noPortal = await create(3);
      const global = await create(1, { enabled: false });
      await service.setForTenant(alvo.id, noPortal.id, false, 'op-1');

      const estados = Object.fromEntries(
        (await service.listForTenant(alvo.id)).map((v) => [v.rule.id, v.state]),
      );
      expect(estados).toEqual({
        [ativa.id]: 'ACTIVE',
        [noPortal.id]: 'DISABLED_TENANT',
        [global.id]: 'DISABLED_GLOBAL',
      });
    });

    it('desligar num portal não afeta os outros; religar volta ao normal; é auditado com o portal', async () => {
      const alvo = await newTenant();
      const outro = await newTenant();
      const rule = await create(5);

      await service.setForTenant(alvo.id, rule.id, false, 'op-1');
      expect((await service.listForTenant(outro.id))[0]!.state).toBe('ACTIVE');
      expect((await service.listForTenant(alvo.id))[0]!.state).toBe('DISABLED_TENANT');

      await service.setForTenant(alvo.id, rule.id, true, 'op-1');
      expect((await service.listForTenant(alvo.id))[0]!.state).toBe('ACTIVE');

      const entries = await db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'notification_rule.tenant_override'),
            eq(auditLog.tenantId, alvo.id),
          ),
        );
      expect(entries.map((e) => (e.after as { enabled: boolean }).enabled)).toEqual([false, true]);
    });

    it('portal ou regra inexistente respondem 404', async () => {
      const alvo = await newTenant();
      const rule = await create(5);
      await expect(service.listForTenant(randomUUID())).rejects.toMatchObject({
        code: 'TENANT_NOT_FOUND',
      });
      await expect(service.setForTenant(alvo.id, randomUUID(), false, 'op')).rejects.toMatchObject({
        code: 'NOTIFICATION_RULE_NOT_FOUND',
      });
      await expect(service.setForTenant(randomUUID(), rule.id, false, 'op')).rejects.toMatchObject({
        code: 'TENANT_NOT_FOUND',
      });
    });
  });
});
