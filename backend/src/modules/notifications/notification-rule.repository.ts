import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import {
  notificationLog,
  notificationRule,
  notificationRuleTenantOverride,
  subscriptionState,
  tenant,
} from '../../shared/database/schema/index';

export type NotificationRuleRow = typeof notificationRule.$inferSelect;

export interface EligibleTenant {
  tenantId: string;
  domain: string;
  locale: string;
  /** Só `INVOICE_DUE`: fim do período vigente. */
  periodEnd: Date | null;
}

const DAY_MS = 86_400_000;

/** Chave de deduplicação do aviso de ativação do trial: uma vez por regra e portal. */
export const trialDedupeKey = (ruleId: string) => `rule:${ruleId}`;
/** Aviso de vencimento: uma vez por regra e período (a renovação muda `period_end`). */
export const invoiceDedupeKey = (ruleId: string, periodEnd: Date) =>
  `rule:${ruleId}:${periodDay(periodEnd)}`;

/**
 * Dia (São Paulo) do fim do período. A chave usa o dia, não o instante: a projeção pode regravar
 * `period_end` com pequena variação (reconciliação, arredondamento) sem reenviar o aviso.
 */
export function periodDay(periodEnd: Date): string {
  return periodEnd.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

/**
 * Regras de aviso automático e a seleção dos portais elegíveis (spec automatic-notifications).
 * A deduplicação final é do índice único de `notification_log`; as consultas só evitam trabalho.
 */
@Injectable()
export class NotificationRuleRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  list(): Promise<NotificationRuleRow[]> {
    return this.db
      .select()
      .from(notificationRule)
      .orderBy(asc(notificationRule.type), asc(notificationRule.days));
  }

  /** Regras ativas globalmente, as que o job avalia. */
  listEnabled(): Promise<NotificationRuleRow[]> {
    return this.db
      .select()
      .from(notificationRule)
      .where(eq(notificationRule.enabled, true))
      .orderBy(asc(notificationRule.type), asc(notificationRule.days));
  }

  async find(id: string): Promise<NotificationRuleRow | undefined> {
    const [row] = await this.db.select().from(notificationRule).where(eq(notificationRule.id, id));
    return row;
  }

  async create(input: typeof notificationRule.$inferInsert): Promise<NotificationRuleRow> {
    const [row] = await this.db.insert(notificationRule).values(input).returning();
    return row!;
  }

  async update(
    id: string,
    patch: Partial<Pick<NotificationRuleRow, 'days' | 'messages' | 'enabled'>>,
  ): Promise<NotificationRuleRow | undefined> {
    const [row] = await this.db
      .update(notificationRule)
      .set(patch)
      .where(eq(notificationRule.id, id))
      .returning();
    return row;
  }

  async remove(id: string): Promise<boolean> {
    const rows = await this.db
      .delete(notificationRule)
      .where(eq(notificationRule.id, id))
      .returning({ id: notificationRule.id });
    return rows.length > 0;
  }

  /** Já existe regra do tipo com esses dias (fora a própria, na edição)? */
  async daysTaken(
    type: NotificationRuleRow['type'],
    days: number,
    exceptId?: string,
  ): Promise<boolean> {
    const rows = await this.db
      .select({ id: notificationRule.id })
      .from(notificationRule)
      .where(and(eq(notificationRule.type, type), eq(notificationRule.days, days)));
    return rows.some((row) => row.id !== exceptId);
  }

  /** Ids das regras desativadas para o portal. */
  async disabledRuleIds(tenantId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ ruleId: notificationRuleTenantOverride.ruleId })
      .from(notificationRuleTenantOverride)
      .where(eq(notificationRuleTenantOverride.tenantId, tenantId));
    return new Set(rows.map((row) => row.ruleId));
  }

  async disableForTenant(tenantId: string, ruleId: string, createdBy: string): Promise<void> {
    await this.db
      .insert(notificationRuleTenantOverride)
      .values({ tenantId, ruleId, createdBy })
      .onConflictDoNothing();
  }

  async enableForTenant(tenantId: string, ruleId: string): Promise<void> {
    await this.db
      .delete(notificationRuleTenantOverride)
      .where(
        and(
          eq(notificationRuleTenantOverride.tenantId, tenantId),
          eq(notificationRuleTenantOverride.ruleId, ruleId),
        ),
      );
  }

  /** Portal sem a regra desligada para ele. */
  private notOverridden(ruleId: string) {
    return sql`not exists (
      select 1 from ${notificationRuleTenantOverride} o
      where o.tenant_id = ${tenant.id} and o.rule_id = ${ruleId}
    )`;
  }

  /**
   * Portais que devem receber a regra agora. Ativação do trial: `ACTIVE`, sem registro de
   * assinatura, instalado há pelo menos `days`, que ainda não recebeu a regra. Vencimento:
   * assinatura `active`/`trialing` (manual ou Stripe) sem cancelamento agendado cujo período
   * vigente termina em até `days` dias.
   */
  async eligible(
    rule: Pick<NotificationRuleRow, 'id' | 'type' | 'days'>,
    now: Date,
  ): Promise<EligibleTenant[]> {
    const columns = {
      tenantId: tenant.id,
      domain: tenant.domain,
      locale: tenant.locale,
    };
    if (rule.type === 'TRIAL_ACTIVATION') {
      const rows = await this.db
        .select(columns)
        .from(tenant)
        .leftJoin(subscriptionState, eq(subscriptionState.tenantId, tenant.id))
        .where(
          and(
            eq(tenant.status, 'ACTIVE'),
            isNull(subscriptionState.tenantId),
            lte(tenant.installedAt, new Date(now.getTime() - rule.days * DAY_MS)),
            this.notOverridden(rule.id),
            sql`not exists (
              select 1 from ${notificationLog} l
              where l.tenant_id = ${tenant.id} and l.type = 'TRIAL_ACTIVATION'
                and l.dedupe_key = ${trialDedupeKey(rule.id)}
            )`,
          ),
        );
      return rows.map((row) => ({ ...row, periodEnd: null }));
    }
    const rows = await this.db
      .select({ ...columns, periodEnd: subscriptionState.periodEnd })
      .from(tenant)
      .innerJoin(subscriptionState, eq(subscriptionState.tenantId, tenant.id))
      .where(
        and(
          eq(tenant.status, 'ACTIVE'),
          inArray(subscriptionState.status, ['active', 'trialing']),
          isNull(subscriptionState.cancelAt),
          gt(subscriptionState.periodEnd, now),
          lte(subscriptionState.periodEnd, new Date(now.getTime() + rule.days * DAY_MS)),
          this.notOverridden(rule.id),
        ),
      );
    return rows;
  }
}
