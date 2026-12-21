import { Inject, Injectable } from '@nestjs/common';
import type { HandoffReasonCode } from '@gptmaker/contracts';
import { and, eq, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { agent } from '../../shared/database/schema/index';

export interface ResultsTotals {
  conversations: number;
  handedOff: number;
  repliedMessages: number;
}

export interface HeatmapCell {
  dow: number;
  hour: number;
  count: number;
}

/**
 * Consultas agregadas do painel de resultados (spec agent-results-panel). Toda consulta filtra
 * `tenant_id` e `agent_id` e agrega no Postgres: nenhuma linha de mensagem sai do banco, só
 * contagens.
 */
@Injectable()
export class ResultsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /**
   * Fuso cru do horário de atendimento, ou `undefined` se o agente não é do tenant ou foi
   * removido (as demais rotas do agente também respondem 404 para `DELETED`).
   */
  async agentTimezone(tenantId: string, agentId: string): Promise<string | null | undefined> {
    const [row] = await this.db
      .select({ timezone: sql<string | null>`${agent.businessHours}->>'timezone'` })
      .from(agent)
      .where(
        and(eq(agent.id, agentId), eq(agent.tenantId, tenantId), sql`${agent.status} <> 'DELETED'`),
      )
      .limit(1);
    return row ? row.timezone : undefined;
  }

  /**
   * Conversas = diálogos com mensagem de entrada atendida (status fora de `SKIPPED_INACTIVE`,
   * `SKIPPED_HUMAN` e `SKIPPED_OUT_OF_HOURS`) ou com transferência na janela; transferidas = diálogos com transferência; respondidas = linhas `OUT` `RESPONDED`
   * (o canal grava uma por resposta entregue).
   */
  async totals(tenantId: string, agentId: string, since: Date): Promise<ResultsTotals> {
    const from = since.toISOString();
    const result = await this.db.execute(sql`
      with inbound as (
        select distinct dialog_id from message_log
        where tenant_id = ${tenantId} and agent_id = ${agentId}
          and direction = 'IN' and created_at >= ${from}::timestamptz
          and status not in ('SKIPPED_INACTIVE', 'SKIPPED_HUMAN', 'SKIPPED_OUT_OF_HOURS')
      ),
      handed as (
        select distinct dialog_id from handoff_event
        where tenant_id = ${tenantId} and agent_id = ${agentId}
          and created_at >= ${from}::timestamptz
      )
      select
        (select count(*) from (select dialog_id from inbound union select dialog_id from handed) d)::int
          as conversations,
        (select count(*) from handed)::int as handed_off,
        (select count(*) from message_log
          where tenant_id = ${tenantId} and agent_id = ${agentId}
            and direction = 'OUT' and status = 'RESPONDED' and created_at >= ${from}::timestamptz)::int
          as replied_messages
    `);
    const row = result.rows[0] as
      { conversations: number; handed_off: number; replied_messages: number } | undefined;
    return {
      conversations: Number(row?.conversations ?? 0),
      handedOff: Number(row?.handed_off ?? 0),
      repliedMessages: Number(row?.replied_messages ?? 0),
    };
  }

  /** Todos os eventos da janela por motivo, do mais frequente ao menos. */
  async handoffsByReason(
    tenantId: string,
    agentId: string,
    since: Date,
  ): Promise<{ reason: HandoffReasonCode; count: number }[]> {
    const result = await this.db.execute(sql`
      select reason, count(*)::int as count from handoff_event
      where tenant_id = ${tenantId} and agent_id = ${agentId} and created_at >= ${since.toISOString()}::timestamptz
      group by reason
      order by count(*) desc, reason
    `);
    return (result.rows as Array<{ reason: HandoffReasonCode; count: number }>).map((row) => ({
      reason: row.reason,
      count: Number(row.count),
    }));
  }

  /**
   * Mensagens de entrada por dia da semana (0 = domingo) e hora cheia no fuso `timezone`, já
   * validado pelo serviço (vai como parâmetro, nunca interpolado).
   */
  async heatmap(
    tenantId: string,
    agentId: string,
    since: Date,
    timezone: string,
  ): Promise<HeatmapCell[]> {
    const result = await this.db.execute(sql`
      select
        extract(dow from created_at at time zone ${timezone})::int as dow,
        extract(hour from created_at at time zone ${timezone})::int as hour,
        count(*)::int as count
      from message_log
      where tenant_id = ${tenantId} and agent_id = ${agentId}
        and direction = 'IN' and created_at >= ${since.toISOString()}::timestamptz
      group by 1, 2
    `);
    return (result.rows as Array<{ dow: number; hour: number; count: number }>).map((row) => ({
      dow: Number(row.dow),
      hour: Number(row.hour),
      count: Number(row.count),
    }));
  }

  /** Primeiro evento de transferência do agente (fora da janela também), ou nulo. */
  async trackingSince(tenantId: string, agentId: string): Promise<Date | null> {
    const result = await this.db.execute(sql`
      select min(created_at) as since from handoff_event
      where tenant_id = ${tenantId} and agent_id = ${agentId}
    `);
    const since = (result.rows[0] as { since: Date | string | null } | undefined)?.since;
    // `execute` devolve o timestamp como texto ou `Date`, conforme o driver.
    return since ? new Date(since) : null;
  }
}
