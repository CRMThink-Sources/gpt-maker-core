import type { BusinessHours, InactivityRules } from '@gptmaker/contracts';
import { INACTIVITY_WINDOW_HOURS } from '@gptmaker/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { agent, agentBot, aiModel, dialogState, tenant } from '../../shared/database/schema/index';

/** Diálogo com contagem de inatividade em andamento e tudo o que a ação precisa (design D4). */
export interface InactivityCandidate {
  tenantId: string;
  dialogId: string;
  agentId: string;
  lastAgentReplyAt: Date;
  inactivityStep: number;
  rules: InactivityRules;
  businessHours: BusinessHours | null;
  installationId: number;
  botId: number | null;
}

export interface CandidateCursor {
  lastAgentReplyAt: Date;
  tenantId: string;
  dialogId: string;
}

/** Menor prazo possível de um degrau: nada vence antes disso (a decisão fina é em código). */
const MIN_AGE_MS = 60_000;

/**
 * Acesso ao estado de inatividade de `dialog_state` (spec agent-inactivity, design D2/D4/D6). A
 * leitura é da varredura do worker, que atravessa portais; toda escrita carrega `tenantId` e
 * `dialogId`.
 */
@Injectable()
export class InactivityRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /**
   * Página de candidatos, do mais antigo ao mais novo, depois de `after`. Repete literalmente
   * `human_active = false` e `last_agent_reply_at IS NOT NULL` para usar o índice parcial. Só traz
   * diálogos de agente ativo, de motor interno (provedor do modelo), com degraus ainda por cumprir,
   * de portal ativo e com resposta dentro da janela de 24 h.
   */
  async candidates(
    now: Date,
    limit: number,
    after: CandidateCursor | null = null,
  ): Promise<InactivityCandidate[]> {
    const rows = await this.db
      .select({
        tenantId: dialogState.tenantId,
        dialogId: dialogState.dialogId,
        agentId: dialogState.agentId,
        lastAgentReplyAt: dialogState.lastAgentReplyAt,
        inactivityStep: dialogState.inactivityStep,
        rules: agent.inactivityRules,
        businessHours: agent.businessHours,
        installationId: tenant.installationId,
        botId: agentBot.botId,
      })
      .from(dialogState)
      .innerJoin(
        agent,
        and(eq(agent.id, dialogState.agentId), eq(agent.tenantId, dialogState.tenantId)),
      )
      .innerJoin(tenant, eq(tenant.id, dialogState.tenantId))
      .innerJoin(aiModel, eq(aiModel.id, agent.modelId))
      .leftJoin(
        agentBot,
        and(eq(agentBot.agentId, agent.id), eq(agentBot.tenantId, dialogState.tenantId)),
      )
      .where(
        and(
          sql`${dialogState.lastAgentReplyAt} IS NOT NULL`,
          eq(dialogState.humanActive, false),
          gte(
            dialogState.lastAgentReplyAt,
            new Date(now.getTime() - INACTIVITY_WINDOW_HOURS * 60 * 60_000),
          ),
          lte(dialogState.lastAgentReplyAt, new Date(now.getTime() - MIN_AGE_MS)),
          // O prazo do próximo degrau pendente (`rules[inactivity_step]`) já venceu: diálogos ainda
          // não vencidos não ocupam as páginas da varredura.
          sql`${dialogState.lastAgentReplyAt} + ((${agent.inactivityRules} -> (${dialogState.inactivityStep})::int) ->> 'afterMinutes')::int * interval '1 minute' <= ${now}`,
          eq(agent.status, 'ACTIVE'),
          eq(tenant.status, 'ACTIVE'),
          eq(aiModel.provider, 'openrouter'),
          sql`${agent.inactivityRules} IS NOT NULL`,
          sql`${dialogState.inactivityStep} < jsonb_array_length(${agent.inactivityRules})`,
          after
            ? sql`(${dialogState.lastAgentReplyAt}, ${dialogState.tenantId}, ${dialogState.dialogId}) > (${after.lastAgentReplyAt}, ${after.tenantId}, ${after.dialogId})`
            : undefined,
        ),
      )
      .orderBy(
        asc(dialogState.lastAgentReplyAt),
        asc(dialogState.tenantId),
        asc(dialogState.dialogId),
      )
      .limit(limit);

    return rows.map((row) => ({
      tenantId: row.tenantId,
      dialogId: row.dialogId,
      agentId: row.agentId,
      lastAgentReplyAt: row.lastAgentReplyAt!,
      inactivityStep: row.inactivityStep,
      rules: row.rules!,
      businessHours: row.businessHours,
      installationId: Number(row.installationId),
      botId: row.botId === null ? null : Number(row.botId),
    }));
  }

  /**
   * Reivindica o degrau `step` da contagem que a varredura viu (`seenReplyAt`). Só uma execução
   * leva (`true`); se o cliente zerou a contagem ou outro worker já reivindicou, devolve `false`.
   */
  async claim(
    tenantId: string,
    dialogId: string,
    seenReplyAt: Date,
    step: number,
  ): Promise<boolean> {
    const rows = await this.db
      .update(dialogState)
      .set({ inactivityStep: step, updatedAt: new Date() })
      .where(
        and(
          eq(dialogState.tenantId, tenantId),
          eq(dialogState.dialogId, dialogId),
          eq(dialogState.lastAgentReplyAt, seenReplyAt),
          eq(dialogState.humanActive, false),
          sql`${dialogState.inactivityStep} < ${step}`,
        ),
      )
      .returning({ dialogId: dialogState.dialogId });
    return rows.length > 0;
  }

  /** Falha transitória na ação: devolve o degrau, se a contagem ainda é a mesma, para tentar de novo. */
  async release(
    tenantId: string,
    dialogId: string,
    seenReplyAt: Date,
    step: number,
    previousStep: number,
  ): Promise<void> {
    await this.db
      .update(dialogState)
      .set({ inactivityStep: previousStep, updatedAt: new Date() })
      .where(
        and(
          eq(dialogState.tenantId, tenantId),
          eq(dialogState.dialogId, dialogId),
          eq(dialogState.lastAgentReplyAt, seenReplyAt),
          eq(dialogState.inactivityStep, step),
        ),
      );
  }
}
