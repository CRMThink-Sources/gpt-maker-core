import { randomBytes, randomUUID } from 'node:crypto';
import type { PlatformEvent } from '@crmthink-sources/platform-sdk';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import { and, eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import Redis from 'ioredis';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CreditCycleService, TRIAL_CREDITS } from '../../src/modules/billing/credit-cycle.service';
import { LedgerService } from '../../src/modules/billing/ledger.service';
import { PaymentsOutbox } from '../../src/modules/payments/payments-outbox';
import { SubscriptionEventsService } from '../../src/modules/payments/subscription-events.service';
import { TenantLifecycle } from '../../src/modules/tenancy/tenant-lifecycle';
import { TenantService, type Tenant } from '../../src/modules/tenancy/tenant.service';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const {
  agent,
  aiModel,
  creditDeduction,
  paymentsOutbox,
  planEntitlement,
  subscriptionState,
  tenant,
} = schema;
const PLAN = 1134;
const PACKAGE = 1200;
const DAY = 86_400_000;

// Eventos de assinatura e compra ⇒ projeção e créditos (specs payments-integration e credit-billing).
describe('ciclo de vida da assinatura', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let ledger: LedgerService;
  let cycles: CreditCycleService;
  let service: SubscriptionEventsService;
  let owner: Tenant;
  let installationId: number;
  let subscriptionId: number;
  let version: number;
  const accessChanged: string[] = [];

  /** Evento no formato do contrato da plataforma; `version` cresce a cada chamada. */
  function event(
    type: string,
    sub: Partial<{
      status: string;
      planId: number;
      periodStart: string;
      periodEnd: string;
      version: number;
      id: number;
    }>,
    data: Record<string, unknown> = {},
  ): PlatformEvent {
    version += 1;
    return {
      eventId: randomUUID(),
      type,
      appCode: 'crmthink.thinkflow',
      installationId,
      memberId: owner.memberId,
      occurredAt: new Date().toISOString(),
      subscription: {
        id: subscriptionId,
        status: 'active',
        modality: 'stripe',
        planId: PLAN,
        periodStart: '2026-10-01T00:00:00.000Z',
        periodEnd: '2026-11-01T00:00:00.000Z',
        version,
        ...sub,
      },
      data,
    } as unknown as PlatformEvent;
  }
  const balance = () => ledger.balance(owner.id);
  const projection = async () =>
    (await db.select().from(subscriptionState).where(eq(subscriptionState.tenantId, owner.id)))[0];

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).start(),
      new RedisContainer('redis:7-alpine').start(),
    ]);
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    const redis = new Redis(redisContainer.getConnectionUrl());
    ledger = new LedgerService(db, redis);
    cycles = new CreditCycleService(ledger, db, redis);
    const lifecycle = new TenantLifecycle();
    lifecycle.register({
      name: 'teste',
      onAccessChanged: async (row: Tenant) => {
        accessChanged.push(row.id);
      },
    } as never);
    service = new SubscriptionEventsService(
      new TenantService(db),
      lifecycle,
      cycles,
      new PaymentsOutbox(db),
      { notify: async () => true } as never,
      db,
    );
    await db.insert(planEntitlement).values([
      { planSpaId: String(PLAN), planType: 'subscription', creditsPerCycle: 1000 },
      { planSpaId: String(PACKAGE), planType: 'one_time', creditsPerPackage: 500 },
      { planSpaId: '1500', planType: 'subscription', creditsPerCycle: 3000 },
    ]);
  });

  beforeEach(async () => {
    accessChanged.length = 0;
    version = 0;
    installationId = Math.floor(Math.random() * 1_000_000);
    subscriptionId = Math.floor(Math.random() * 1_000_000);
    const code = randomBytes(4).toString('hex');
    const [row] = await db
      .insert(tenant)
      .values({
        installationId: String(installationId),
        memberId: code,
        domain: `${code}.b24.com`,
        tenantCode: code,
      })
      .returning();
    owner = row!;
  });

  afterAll(async () => {
    await pool?.end();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  it('trial: 500 créditos em TRIAL até o fim do trial, projeção e acesso avisado', async () => {
    const trialEndsAt = '2026-10-15T00:00:00.000Z';
    await service.handle(
      event('subscription.trial_started', { status: 'trialing' }, { trialEndsAt, trialDays: 14 }),
    );
    expect(await balance()).toMatchObject({
      trial: TRIAL_CREDITS,
      plan: 0,
      trialEndsAt: new Date(trialEndsAt),
    });
    expect(await projection()).toMatchObject({
      subscriptionId: String(subscriptionId),
      status: 'trialing',
      planId: String(PLAN),
    });
    expect(accessChanged).toEqual([owner.id]);
  });

  it('plano contratado durante o trial: GRANT do plano e TRIAL intocada', async () => {
    await service.handle(
      event(
        'subscription.trial_started',
        { status: 'trialing' },
        { trialEndsAt: '2026-10-15T00:00:00Z', trialDays: 14 },
      ),
    );
    await ledger.debit({
      tenantId: owner.id,
      key: `msg:${owner.id}:x`,
      amount: 200,
      modelCode: 'M',
      unitCost: 200,
      createdBy: 't',
    });
    await service.handle(
      event('subscription.activated', {}, { effectiveAt: '2026-10-05T00:00:00Z' }),
    );
    expect(await balance()).toMatchObject({
      trial: 300,
      plan: 1000,
      expiresAt: new Date('2026-11-01T00:00:00.000Z'),
    });
  });

  it('início de ciclo: EXPIRE de PLAN e EXTRA e GRANT; repetição não concede de novo', async () => {
    await service.handle(event('subscription.activated', {}));
    await ledger.debit({
      tenantId: owner.id,
      key: `msg:${owner.id}:a`,
      amount: 700,
      modelCode: 'M',
      unitCost: 700,
      createdBy: 't',
    });
    await ledger.credit({
      tenantId: owner.id,
      key: `purchase:${owner.id}:x`,
      wallet: 'EXTRA',
      type: 'TOPUP',
      amount: 50,
      createdBy: 't',
    });
    expect(await balance()).toMatchObject({ plan: 300, extra: 50 });

    const renewal = event('subscription.renewed', {
      periodStart: '2026-11-01T00:00:00.000Z',
      periodEnd: '2026-12-01T00:00:00.000Z',
    });
    await service.handle(renewal);
    expect(await balance()).toMatchObject({
      plan: 1000,
      extra: 0,
      expiresAt: new Date('2026-12-01T00:00:00.000Z'),
    });

    // Mesma virada de novo (reentrega com versão nova): nada muda.
    await service.handle(
      event('subscription.renewed', {
        periodStart: '2026-11-01T00:00:00.000Z',
        periodEnd: '2026-12-01T00:00:00.000Z',
      }),
    );
    expect(await balance()).toMatchObject({ plan: 1000, extra: 0 });
  });

  it('ciclo anterior negativo: o GRANT abate', async () => {
    await service.handle(event('subscription.activated', {}));
    await ledger.debit({
      tenantId: owner.id,
      key: `msg:${owner.id}:b`,
      amount: 1020,
      modelCode: 'M',
      unitCost: 1020,
      createdBy: 't',
    });
    await service.handle(
      event('subscription.renewed', {
        periodStart: '2026-11-01T00:00:00.000Z',
        periodEnd: '2026-12-01T00:00:00.000Z',
      }),
    );
    expect((await balance()).plan).toBe(980);
  });

  it('dedução de estorno pendente é abatida no novo ciclo, e o que sobra fica para o seguinte', async () => {
    const [deduction] = await db
      .insert(creditDeduction)
      .values({
        tenantId: owner.id,
        amount: 1300,
        remaining: 1300,
        refChargeId: `ch_${randomUUID()}`,
      })
      .returning();
    await service.handle(event('subscription.activated', {}));
    expect((await balance()).plan).toBe(0);
    let [row] = await db
      .select()
      .from(creditDeduction)
      .where(eq(creditDeduction.id, deduction!.id));
    expect(row!.remaining).toBe(300);

    await service.handle(
      event('subscription.renewed', {
        periodStart: '2026-11-01T00:00:00.000Z',
        periodEnd: '2026-12-01T00:00:00.000Z',
      }),
    );
    expect((await balance()).plan).toBe(700);
    [row] = await db.select().from(creditDeduction).where(eq(creditDeduction.id, deduction!.id));
    expect(row!.remaining).toBe(0);
  });

  it('evento com versão antiga é obsoleto e não tem efeito', async () => {
    await service.handle(event('subscription.activated', {}));
    const stale = event('subscription.renewed', {
      version: 1,
      periodStart: '2026-11-01T00:00:00.000Z',
      periodEnd: '2026-12-01T00:00:00.000Z',
    });
    await service.handle(event('subscription.past_due', { status: 'past_due' }));
    await expect(service.handle(stale)).resolves.toEqual({ kind: 'obsolete' });
    expect(await projection()).toMatchObject({ status: 'past_due' });
    expect((await balance()).plan).toBe(1000);
  });

  it('assinatura encerrada: expira trial, plano e adicional', async () => {
    await service.handle(
      event(
        'subscription.trial_started',
        { status: 'trialing' },
        { trialEndsAt: '2026-10-15T00:00:00Z', trialDays: 14 },
      ),
    );
    await service.handle(event('subscription.activated', {}));
    await service.handle(event('subscription.ended', { status: 'cancelled' }));
    expect(await balance()).toMatchObject({
      trial: 0,
      plan: 0,
      extra: 0,
      expiresAt: null,
      trialEndsAt: null,
    });
    expect(await projection()).toMatchObject({ status: 'cancelled' });
  });

  it('pacote pago: TOPUP em EXTRA (créditos × quantidade), uma vez só', async () => {
    await service.handle(event('subscription.activated', {}));
    const paid = event(
      'purchase.paid',
      {},
      { purchaseId: 77, planId: PACKAGE, quantity: 2, chargeId: 'ch_1' },
    );
    await service.handle(paid);
    await service.handle({ ...paid, eventId: randomUUID() } as PlatformEvent);
    expect((await balance()).extra).toBe(1000);
  });

  it('pacote sem créditos cadastrados: falha para tratamento manual', async () => {
    await expect(
      service.handle(
        event('purchase.paid', {}, { purchaseId: 78, planId: 9999, quantity: 1, chargeId: null }),
      ),
    ).rejects.toThrow('sem créditos cadastrados');
  });

  it('plano sem direitos cadastrados: ciclo sem créditos, datas atualizadas', async () => {
    await service.handle(event('subscription.activated', { planId: 4242 }));
    expect(await balance()).toMatchObject({
      plan: 0,
      expiresAt: new Date('2026-11-01T00:00:00.000Z'),
    });
  });

  it('assinatura nova agenda o espelho dos agentes não removidos', async () => {
    const [model] = await db
      .insert(aiModel)
      .values({
        code: `M_${randomBytes(3).toString('hex')}`,
        displayName: 'M',
        creditsPerResponse: 1,
      })
      .returning();
    const base = {
      tenantId: owner.id,
      name: 'Ana',
      type: 'SUPPORT' as const,
      communicationType: 'NORMAL' as const,
      modelId: model!.id,
    };
    const [live] = await db
      .insert(agent)
      .values({ ...base, gptmakerAgentId: `gm-${randomUUID()}`, webhookTokenHash: randomUUID() })
      .returning();
    await db.insert(agent).values({
      ...base,
      gptmakerAgentId: `gm-${randomUUID()}`,
      webhookTokenHash: randomUUID(),
      status: 'DELETED',
    });

    await service.handle(event('subscription.activated', {}));
    const queued = await db
      .select()
      .from(paymentsOutbox)
      .where(and(eq(paymentsOutbox.tenantId, owner.id)));
    expect(queued.map((row) => row.aggregateRef)).toEqual([live!.id]);

    // Renovação da mesma assinatura não agenda de novo.
    await service.handle(
      event('subscription.renewed', {
        periodStart: '2026-11-01T00:00:00.000Z',
        periodEnd: '2026-12-01T00:00:00.000Z',
      }),
    );
    expect(
      await db.select().from(paymentsOutbox).where(eq(paymentsOutbox.tenantId, owner.id)),
    ).toHaveLength(1);
  });

  it('job do trial: expira TRIAL vencida mesmo com plano ativo', async () => {
    await service.handle(
      event(
        'subscription.trial_started',
        { status: 'trialing' },
        { trialEndsAt: '2026-10-15T00:00:00Z', trialDays: 14 },
      ),
    );
    await service.handle(event('subscription.activated', {}));
    expect(await cycles.expireTrials(new Date('2026-10-14T00:00:00Z'))).toBe(0);
    await cycles.expireTrials(new Date(Date.parse('2026-10-15T00:00:00Z') + DAY));
    expect(await balance()).toMatchObject({ trial: 0, plan: 1000 });
  });

  it('mesmo período ativado de novo com outro eventId: não expira o que acabou de conceder', async () => {
    // Sem saldo antes da ativação, o EXPIRE do início do ciclo não grava lançamento.
    await service.handle(event('subscription.activated', {}));
    await service.handle(event('subscription.activated', {}));
    expect(await balance()).toMatchObject({ plan: 1000, total: 1000 });
  });

  describe('troca de plano', () => {
    const BIG = 1500;

    it('upgrade imediato: GRANT proporcional da diferença, uma vez por decisão', async () => {
      await service.handle(event('subscription.activated', {}));
      const changed = event(
        'subscription.plan_changed',
        { planId: BIG },
        {
          previousPlanId: PLAN,
          planId: BIG,
          effective: 'immediate',
          remainingFraction: 0.5,
        },
      );
      await service.handle(changed);
      // (3000 - 1000) × 0,5 = 1000
      expect(await balance()).toMatchObject({ plan: 2000 });
      expect(await projection()).toMatchObject({ planId: String(BIG), nextPlanId: null });

      // Reentrega com outro eventId e a mesma versão: nada novo.
      await service.handle({ ...changed, eventId: randomUUID() } as PlatformEvent);
      expect((await balance()).plan).toBe(2000);
    });

    it('downgrade: plano atual até a renovação, que aplica o novo e limpa o futuro', async () => {
      await service.handle(event('subscription.activated', { planId: BIG }));
      expect((await balance()).plan).toBe(3000);
      await service.handle(
        event(
          'subscription.plan_changed',
          { planId: PLAN },
          {
            previousPlanId: BIG,
            planId: PLAN,
            effective: 'next_period',
          },
        ),
      );
      expect(await projection()).toMatchObject({ planId: String(BIG), nextPlanId: String(PLAN) });
      expect((await balance()).plan).toBe(3000);

      await service.handle(
        event('subscription.renewed', {
          planId: PLAN,
          periodStart: '2026-11-01T00:00:00.000Z',
          periodEnd: '2026-12-01T00:00:00.000Z',
        }),
      );
      expect(await projection()).toMatchObject({ planId: String(PLAN), nextPlanId: null });
      expect((await balance()).plan).toBe(1000);
    });
  });

  describe('estornos', () => {
    const deductionOf = async (chargeId: string) =>
      (await db.select().from(creditDeduction).where(eq(creditDeduction.refChargeId, chargeId)))[0];
    const spend = (key: string, amount: number) =>
      ledger.debit({
        tenantId: owner.id,
        key: `msg:${owner.id}:${key}`,
        amount,
        modelCode: 'M',
        unitCost: amount,
        createdBy: 't',
      });
    const buyPackage = (purchaseId: number) =>
      service.handle(
        event(
          'purchase.paid',
          {},
          {
            purchaseId,
            planId: PACKAGE,
            quantity: 1,
            chargeId: `ch_${purchaseId}`,
          },
        ),
      );

    it('pacote com parte gasta: REFUND do que sobra e dedução do gasto; repetir não lança', async () => {
      await service.handle(event('subscription.activated', {}));
      const purchaseId = Math.floor(Math.random() * 1_000_000);
      const chargeId = `ch_${randomUUID()}`;
      await buyPackage(purchaseId);
      await spend('a', 1300); // PLAN 1000 inteiro e 300 dos 500 do pacote
      expect(await balance()).toMatchObject({ plan: 0, extra: 200 });

      const refunded = event(
        'charge.refunded',
        {},
        {
          chargeId,
          source: 'purchase',
          purchaseId,
          amountRefunded: 5000,
          amount: 5000,
        },
      );
      await service.handle(refunded);
      expect(await balance()).toMatchObject({ extra: 0 });
      expect(await deductionOf(chargeId)).toMatchObject({ amount: 300, remaining: 300 });

      await service.handle({ ...refunded, eventId: randomUUID() } as PlatformEvent);
      await service.handle(
        event(
          'charge.disputed',
          {},
          {
            chargeId,
            disputeId: 'dp_1',
            source: 'purchase',
            purchaseId,
            amount: 5000,
            reason: 'fraudulent',
          },
        ),
      );
      expect(await deductionOf(chargeId)).toMatchObject({ amount: 300, remaining: 300 });

      // Novo ciclo: GRANT de 1000 e ADJUSTMENT de -300 ⇒ PLAN 700.
      await service.handle(
        event('subscription.renewed', {
          periodStart: '2026-11-01T00:00:00.000Z',
          periodEnd: '2026-12-01T00:00:00.000Z',
        }),
      );
      expect((await balance()).plan).toBe(700);
      expect(await deductionOf(chargeId)).toMatchObject({ remaining: 0 });
    });

    it('reembolso parcial e depois o resto: só a diferença', async () => {
      await service.handle(event('subscription.activated', {}));
      const purchaseId = Math.floor(Math.random() * 1_000_000);
      const chargeId = `ch_${randomUUID()}`;
      await buyPackage(purchaseId);
      const refund = (amountRefunded: number) =>
        service.handle(
          event(
            'charge.refunded',
            {},
            {
              chargeId,
              source: 'purchase',
              purchaseId,
              amountRefunded,
              amount: 5000,
            },
          ),
        );
      await refund(2500);
      expect((await balance()).extra).toBe(250);
      await refund(5000);
      expect((await balance()).extra).toBe(0);
      expect(await deductionOf(chargeId)).toBeUndefined();
    });

    it('contestação de fatura da renovação: créditos daquele ciclo', async () => {
      await service.handle(event('subscription.activated', {}));
      await service.handle(
        event(
          'subscription.renewed',
          { periodStart: '2026-11-01T00:00:00.000Z', periodEnd: '2026-12-01T00:00:00.000Z' },
          { invoiceId: 'in_renew', previousPeriodEnd: '2026-11-01T00:00:00.000Z' },
        ),
      );
      await spend('b', 400);
      const chargeId = `ch_${randomUUID()}`;
      await service.handle(
        event(
          'charge.disputed',
          {},
          {
            chargeId,
            disputeId: 'dp_2',
            source: 'invoice',
            invoiceId: 'in_renew',
            amount: 10000,
            reason: 'fraudulent',
          },
        ),
      );
      expect((await balance()).plan).toBe(0);
      expect(await deductionOf(chargeId)).toMatchObject({ amount: 400 });
    });

    it('fatura não identificada: ciclo mais recente da assinatura', async () => {
      await service.handle(event('subscription.activated', {}));
      const chargeId = `ch_${randomUUID()}`;
      await service.handle(
        event(
          'charge.refunded',
          {},
          {
            chargeId,
            source: 'invoice',
            invoiceId: 'in_first',
            amountRefunded: 10000,
            amount: 10000,
          },
        ),
      );
      expect((await balance()).plan).toBe(0);
    });

    it('cobrança sem créditos identificados: nada muda', async () => {
      await service.handle(event('subscription.activated', {}));
      await service.handle(
        event(
          'charge.refunded',
          {},
          {
            chargeId: `ch_${randomUUID()}`,
            source: 'purchase',
            purchaseId: 424242,
            amountRefunded: 100,
            amount: 100,
          },
        ),
      );
      expect((await balance()).plan).toBe(1000);
    });
  });

  it('cancelamento agendado: grava a data; renovação limpa', async () => {
    await service.handle(event('subscription.activated', {}));
    await service.handle(
      event('subscription.cancel_scheduled', {}, { effectiveAt: '2026-11-01T00:00:00.000Z' }),
    );
    expect(await projection()).toMatchObject({ cancelAt: new Date('2026-11-01T00:00:00.000Z') });

    await service.handle(
      event('subscription.renewed', {
        periodStart: '2026-11-01T00:00:00.000Z',
        periodEnd: '2026-12-01T00:00:00.000Z',
      }),
    );
    expect(await projection()).toMatchObject({ cancelAt: null });
  });
});
