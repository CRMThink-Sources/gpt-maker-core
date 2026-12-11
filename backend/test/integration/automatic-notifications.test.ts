import { randomBytes, randomUUID } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { and, eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AutomaticNotificationsService } from '../../src/modules/notifications/automatic-notifications.service';
import {
  NotificationRuleRepository,
  periodDay,
} from '../../src/modules/notifications/notification-rule.repository';
import { NotificationService } from '../../src/modules/notifications/notification.service';
import { TenantService } from '../../src/modules/tenancy/tenant.service';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { notificationLog, notificationRule, subscriptionState, tenant } = schema;

const DAY_MS = 86_400_000;
const NOW = new Date('2026-12-10T12:00:00Z');
const inDays = (days: number) => new Date(NOW.getTime() + days * DAY_MS);

// Avisos automáticos (spec automatic-notifications).
describe('avisos automáticos', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let rules: NotificationRuleRepository;
  let service: AutomaticNotificationsService;
  let seeded: Array<typeof notificationRule.$inferSelect>;

  async function newTenant(
    overrides: Partial<typeof tenant.$inferInsert> & { installedDaysAgo?: number } = {},
  ) {
    const { installedDaysAgo = 10, ...rest } = overrides;
    const code = randomBytes(4).toString('hex');
    const [row] = await db
      .insert(tenant)
      .values({
        installationId: code,
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
        installedAt: new Date(NOW.getTime() - installedDaysAgo * DAY_MS),
        ...rest,
      })
      .returning();
    return row!;
  }

  const subscribe = (
    tenantId: string,
    values: Partial<typeof subscriptionState.$inferInsert> = {},
  ) =>
    db.insert(subscriptionState).values({
      tenantId,
      subscriptionId: randomUUID(),
      status: 'active',
      modality: 'manual',
      version: 1,
      periodEnd: inDays(2),
      ...values,
    });

  const newRule = (
    type: 'TRIAL_ACTIVATION' | 'INVOICE_DUE',
    days: number,
    extra: Partial<typeof notificationRule.$inferInsert> = {},
  ) =>
    rules.create({
      type,
      days,
      messages: { 'pt-BR': 'Vence em {{dias}} ({{data}}) {{portal}}', en: 'Due in {{dias}}' },
      createdBy: 'op',
      ...extra,
    });

  const logsOf = (tenantId: string, type: 'TRIAL_ACTIVATION' | 'INVOICE_DUE') =>
    db
      .select()
      .from(notificationLog)
      .where(and(eq(notificationLog.tenantId, tenantId), eq(notificationLog.type, type)));

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    rules = new NotificationRuleRepository(db as never);
    const notifications = new NotificationService(
      {} as never,
      new TenantService(db as never),
      db as never,
      {} as never,
    );
    service = new AutomaticNotificationsService(rules, notifications);
    seeded = await rules.list();
  });

  beforeEach(async () => {
    // Cada caso monta as próprias regras; as do seed da migration são conferidas à parte.
    await db.delete(notificationRule);
  });

  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  it('a migration semeia o vencimento de 3 e 1 dia, ativos', () => {
    expect(
      seeded.map((r) => [r.type, r.days, r.enabled]).sort((a, b) => Number(a[1]) - Number(b[1])),
    ).toEqual([
      ['INVOICE_DUE', 1, true],
      ['INVOICE_DUE', 3, true],
    ]);
    expect(seeded[0]!.messages.es).toContain('{{dias}}');
  });

  describe('ativação do trial', () => {
    it('avisa o portal ativo sem assinatura passados os dias; uma vez só', async () => {
      const rule = await newRule('TRIAL_ACTIVATION', 2);
      const alvo = await newTenant({ installedDaysAgo: 2 });

      expect((await service.run(NOW)).enqueued).toBeGreaterThanOrEqual(1);
      expect(await logsOf(alvo.id, 'TRIAL_ACTIVATION')).toHaveLength(1);
      expect((await logsOf(alvo.id, 'TRIAL_ACTIVATION'))[0]!.dedupeKey).toBe(`rule:${rule.id}`);

      await service.run(NOW);
      expect(await logsOf(alvo.id, 'TRIAL_ACTIVATION')).toHaveLength(1);
    });

    it('não avisa instalação recente, quem já tem assinatura, nem portal que não está ativo', async () => {
      await newRule('TRIAL_ACTIVATION', 2);
      const recente = await newTenant({ installedDaysAgo: 1 });
      const comTrial = await newTenant();
      await subscribe(comTrial.id, { status: 'trialing' });
      const suspenso = await newTenant({ status: 'SUSPENDED' });
      const desinstalado = await newTenant({ status: 'UNINSTALLED' });

      await service.run(NOW);
      for (const t of [recente, comTrial, suspenso, desinstalado]) {
        expect(await logsOf(t.id, 'TRIAL_ACTIVATION')).toHaveLength(0);
      }
    });

    it('regra criada depois da instalação alcança os portais antigos na próxima execução', async () => {
      const antigo = await newTenant({ installedDaysAgo: 30 });
      await service.run(NOW);
      expect(await logsOf(antigo.id, 'TRIAL_ACTIVATION')).toHaveLength(0);

      await newRule('TRIAL_ACTIVATION', 3);
      await service.run(NOW);
      expect(await logsOf(antigo.id, 'TRIAL_ACTIVATION')).toHaveLength(1);
    });

    it('texto no idioma do portal, com queda para pt-BR e marcadores preenchidos', async () => {
      await newRule('TRIAL_ACTIVATION', 0, {
        messages: { 'pt-BR': 'Ative {{portal}}', en: 'Activate {{portal}}' },
      });
      const en = await newTenant({ locale: 'en' });
      const es = await newTenant({ locale: 'es' });

      await service.run(NOW);
      expect((await logsOf(en.id, 'TRIAL_ACTIVATION'))[0]!.message).toBe(`Activate ${en.domain}`);
      expect((await logsOf(es.id, 'TRIAL_ACTIVATION'))[0]!.message).toBe(`Ative ${es.domain}`);
    });
  });

  describe('vencimento da fatura', () => {
    it.each(['manual', 'stripe'] as const)(
      'avisa assinatura %s dentro do prazo',
      async (modality) => {
        await newRule('INVOICE_DUE', 5);
        const alvo = await newTenant();
        await subscribe(alvo.id, { modality, periodEnd: inDays(4) });

        await service.run(NOW);
        const [log] = await logsOf(alvo.id, 'INVOICE_DUE');
        expect(log?.message).toContain('4 dias');
      },
    );

    it('não avisa fora do prazo, cancelada, em atraso ou com cancelamento agendado', async () => {
      await newRule('INVOICE_DUE', 5);
      const longe = await newTenant();
      await subscribe(longe.id, { periodEnd: inDays(20) });
      const cancelada = await newTenant();
      await subscribe(cancelada.id, { status: 'cancelled' });
      const emAtraso = await newTenant();
      await subscribe(emAtraso.id, { status: 'past_due' });
      const agendada = await newTenant();
      await subscribe(agendada.id, { cancelAt: inDays(2) });
      const vencida = await newTenant();
      await subscribe(vencida.id, { periodEnd: inDays(-1) });

      await service.run(NOW);
      for (const t of [longe, cancelada, emAtraso, agendada, vencida]) {
        expect(await logsOf(t.id, 'INVOICE_DUE')).toHaveLength(0);
      }
    });

    it('primeiro e segundo aviso: o de prazo maior sai logo, o de 1 dia só quando chega', async () => {
      const cinco = await newRule('INVOICE_DUE', 5);
      const um = await newRule('INVOICE_DUE', 1);
      const alvo = await newTenant();
      await subscribe(alvo.id, { periodEnd: inDays(2) });

      await service.run(NOW);
      let keys = (await logsOf(alvo.id, 'INVOICE_DUE')).map((l) => l.dedupeKey);
      expect(keys).toEqual([`rule:${cinco.id}:${periodDay(inDays(2))}`]);

      await service.run(new Date(NOW.getTime() + 1.5 * DAY_MS));
      keys = (await logsOf(alvo.id, 'INVOICE_DUE')).map((l) => l.dedupeKey).sort();
      expect(keys).toEqual(
        [
          `rule:${cinco.id}:${periodDay(inDays(2))}`,
          `rule:${um.id}:${periodDay(inDays(2))}`,
        ].sort(),
      );
    });

    it('com as duas regras já cobrindo o portal, só a de menor prazo sai', async () => {
      await newRule('INVOICE_DUE', 3);
      const um = await newRule('INVOICE_DUE', 1);
      const alvo = await newTenant();
      await subscribe(alvo.id, { periodEnd: inDays(0.5) });

      await service.run(NOW);
      const logs = await logsOf(alvo.id, 'INVOICE_DUE');
      expect(logs.map((l) => l.dedupeKey)).toEqual([`rule:${um.id}:${periodDay(inDays(0.5))}`]);
    });

    it('a chave resiste a pequena variação do fim do período no mesmo dia', async () => {
      await newRule('INVOICE_DUE', 5);
      const alvo = await newTenant();
      await subscribe(alvo.id, { periodEnd: inDays(3) });
      await service.run(NOW);

      await db
        .update(subscriptionState)
        .set({ periodEnd: new Date(inDays(3).getTime() + 60_000) })
        .where(eq(subscriptionState.tenantId, alvo.id));
      await service.run(NOW);
      expect(await logsOf(alvo.id, 'INVOICE_DUE')).toHaveLength(1);
    });

    it('portal que não está ativo não recebe o vencimento', async () => {
      await newRule('INVOICE_DUE', 5);
      const suspenso = await newTenant({ status: 'SUSPENDED' });
      await subscribe(suspenso.id, { periodEnd: inDays(2) });
      const desinstalado = await newTenant({ status: 'UNINSTALLED' });
      await subscribe(desinstalado.id, { periodEnd: inDays(2) });

      await service.run(NOW);
      expect(await logsOf(suspenso.id, 'INVOICE_DUE')).toHaveLength(0);
      expect(await logsOf(desinstalado.id, 'INVOICE_DUE')).toHaveLength(0);
    });

    it.each([
      ['en', 'Due in 2 days (12/12/2026)'],
      ['es', 'Vence en 2 días (12/12/2026)'],
    ] as const)('vencimento em %s com dias e data no idioma', async (locale, esperado) => {
      await newRule('INVOICE_DUE', 5, {
        messages: {
          'pt-BR': 'Vence em {{dias}} ({{data}})',
          en: 'Due in {{dias}} ({{data}})',
          es: 'Vence en {{dias}} ({{data}})',
        },
      });
      const alvo = await newTenant({ locale });
      await subscribe(alvo.id, { periodEnd: inDays(2) });

      await service.run(NOW);
      expect((await logsOf(alvo.id, 'INVOICE_DUE'))[0]!.message).toBe(esperado);
    });

    it('renovação do período volta a avisar', async () => {
      await newRule('INVOICE_DUE', 5);
      const alvo = await newTenant();
      await subscribe(alvo.id, { periodEnd: inDays(3) });
      await service.run(NOW);
      await service.run(NOW);
      expect(await logsOf(alvo.id, 'INVOICE_DUE')).toHaveLength(1);

      const renovado = new Date(NOW.getTime() + 33 * DAY_MS);
      await db
        .update(subscriptionState)
        .set({ periodEnd: renovado })
        .where(eq(subscriptionState.tenantId, alvo.id));
      await service.run(new Date(renovado.getTime() - 4 * DAY_MS));
      expect(await logsOf(alvo.id, 'INVOICE_DUE')).toHaveLength(2);
    });
  });

  describe('desativação', () => {
    it('regra desativada globalmente não avisa ninguém', async () => {
      await newRule('TRIAL_ACTIVATION', 0, { enabled: false });
      const alvo = await newTenant();
      await service.run(NOW);
      expect(await logsOf(alvo.id, 'TRIAL_ACTIVATION')).toHaveLength(0);
    });

    it('desativar num portal não afeta os outros, e reativar volta a torná-lo elegível', async () => {
      const rule = await newRule('TRIAL_ACTIVATION', 0);
      const desligado = await newTenant();
      const ligado = await newTenant();
      await rules.disableForTenant(desligado.id, rule.id, 'op');

      await service.run(NOW);
      expect(await logsOf(desligado.id, 'TRIAL_ACTIVATION')).toHaveLength(0);
      expect(await logsOf(ligado.id, 'TRIAL_ACTIVATION')).toHaveLength(1);

      await rules.enableForTenant(desligado.id, rule.id);
      await service.run(NOW);
      expect(await logsOf(desligado.id, 'TRIAL_ACTIVATION')).toHaveLength(1);
    });

    it('excluir a regra apaga as exceções por portal', async () => {
      const rule = await newRule('TRIAL_ACTIVATION', 0);
      const alvo = await newTenant();
      await rules.disableForTenant(alvo.id, rule.id, 'op');
      expect(await rules.remove(rule.id)).toBe(true);
      expect((await rules.disabledRuleIds(alvo.id)).size).toBe(0);
    });
  });

  describe('concorrência', () => {
    it('duas execuções ao mesmo tempo geram um aviso por portal', async () => {
      await newRule('TRIAL_ACTIVATION', 0);
      await newRule('INVOICE_DUE', 5);
      const alvo = await newTenant();
      await subscribe(alvo.id, { periodEnd: inDays(3) });

      await Promise.all([service.run(NOW), service.run(NOW), service.run(NOW)]);
      expect(await logsOf(alvo.id, 'TRIAL_ACTIVATION')).toHaveLength(0);
      expect(await logsOf(alvo.id, 'INVOICE_DUE')).toHaveLength(1);

      const semAssinatura = await newTenant();
      await Promise.all([service.run(NOW), service.run(NOW)]);
      expect(await logsOf(semAssinatura.id, 'TRIAL_ACTIVATION')).toHaveLength(1);
    });
  });

  it('a regra de dias repetidos no mesmo tipo é recusada pelo banco', async () => {
    await newRule('INVOICE_DUE', 5);
    await expect(newRule('INVOICE_DUE', 5)).rejects.toThrow();
    expect(await rules.daysTaken('INVOICE_DUE', 5)).toBe(true);
    expect(await rules.daysTaken('TRIAL_ACTIVATION', 5)).toBe(false);
  });
});
