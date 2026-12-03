import { Inject, Injectable } from '@nestjs/common';
import {
  BROADCAST_TENANTS_MAX,
  type BroadcastAudienceFilter,
  type BroadcastAudiencePreview,
  toLocale,
} from '@gptmaker/contracts';
import { and, desc, eq, inArray, isNull, lte, type SQL, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import {
  agent,
  messageLog,
  subscriptionState,
  tenant,
  tenantBalance,
} from '../../shared/database/schema/index';

const DAY_MS = 86_400_000;

/**
 * Público das campanhas do backoffice (spec backoffice-broadcast-notifications, "Público por
 * filtro"). Os critérios usam as mesmas fontes da lista de portais: saldo = soma de
 * `tenant_balance`, última mensagem = `message_log.created_at`, agente ativo = `agent.status`.
 * "Trial não ativado" é o portal sem linha em `subscription_state` (a linha só nasce com o evento
 * `subscription.trial_started` da plataforma), por isso há o corte "instalado há N dias".
 * Só portais `ACTIVE` entram por filtro.
 */
@Injectable()
export class BroadcastAudienceService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async preview(
    filter: BroadcastAudienceFilter,
    now = new Date(),
  ): Promise<BroadcastAudiencePreview> {
    const where = this.conditions(filter, now);
    const from = this.db
      .select({
        id: tenant.id,
        domain: tenant.domain,
        tenantCode: tenant.tenantCode,
        locale: tenant.locale,
        installedAt: tenant.installedAt,
        subscriptionStatus: subscriptionState.status,
      })
      .from(tenant)
      .leftJoin(subscriptionState, eq(subscriptionState.tenantId, tenant.id))
      .leftJoin(tenantBalance, eq(tenantBalance.tenantId, tenant.id))
      .where(where);
    const [rows, [count]] = await Promise.all([
      // Mais recentes primeiro; a lista mostrada é limitada ao máximo de uma campanha.
      from.orderBy(desc(tenant.installedAt)).limit(BROADCAST_TENANTS_MAX),
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(tenant)
        .leftJoin(subscriptionState, eq(subscriptionState.tenantId, tenant.id))
        .leftJoin(tenantBalance, eq(tenantBalance.tenantId, tenant.id))
        .where(where),
    ]);
    return {
      total: count?.total ?? 0,
      tenants: rows.map((row) => ({
        id: row.id,
        domain: row.domain,
        tenantCode: row.tenantCode,
        locale: toLocale(row.locale),
        installedAt: row.installedAt.toISOString(),
        subscriptionStatus: row.subscriptionStatus,
      })),
    };
  }

  /**
   * Confere a lista confirmada pela tela: devolve os ids que não existem ou foram desinstalados
   * (a seleção manual aceita qualquer outro status, inclusive suspenso).
   */
  async invalidIds(tenantIds: string[]): Promise<{
    missing: string[];
    uninstalled: Array<{ id: string; domain: string }>;
  }> {
    if (tenantIds.length === 0) return { missing: [], uninstalled: [] };
    const found = await this.db
      .select({ id: tenant.id, domain: tenant.domain, status: tenant.status })
      .from(tenant)
      .where(inArray(tenant.id, tenantIds));
    const known = new Set(found.map((row) => row.id));
    return {
      missing: tenantIds.filter((id) => !known.has(id)),
      uninstalled: found
        .filter((row) => row.status === 'UNINSTALLED')
        .map((row) => ({ id: row.id, domain: row.domain })),
    };
  }

  private conditions(filter: BroadcastAudienceFilter, now: Date): SQL | undefined {
    const conditions: Array<SQL | undefined> = [eq(tenant.status, 'ACTIVE')];
    if (filter.trialNotActivated) conditions.push(isNull(subscriptionState.tenantId));
    if (filter.installedAtLeastDays !== undefined) {
      conditions.push(
        lte(tenant.installedAt, new Date(now.getTime() - filter.installedAtLeastDays * DAY_MS)),
      );
    }
    if (filter.subscriptionStatus) {
      conditions.push(inArray(subscriptionState.status, filter.subscriptionStatus));
    }
    if (filter.zeroBalance) {
      conditions.push(
        sql`(coalesce(${tenantBalance.trialBalance}, 0) + coalesce(${tenantBalance.planBalance}, 0) + coalesce(${tenantBalance.extraBalance}, 0)) = 0`,
      );
    }
    if (filter.noActiveAgent) {
      conditions.push(
        sql`not exists (select 1 from ${agent} where ${agent.tenantId} = ${tenant.id} and ${agent.status} = 'ACTIVE')`,
      );
    }
    if (filter.noMessagesForDays !== undefined) {
      const since = new Date(now.getTime() - filter.noMessagesForDays * DAY_MS);
      conditions.push(
        sql`not exists (select 1 from ${messageLog} where ${messageLog.tenantId} = ${tenant.id} and ${messageLog.createdAt} > ${since.toISOString()}::timestamptz)`,
      );
    }
    if (filter.locales) conditions.push(inArray(tenant.locale, filter.locales));
    return and(...conditions);
  }
}
