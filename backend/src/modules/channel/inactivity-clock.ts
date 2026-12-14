import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { dialogState } from '../../shared/database/schema/index';

/**
 * Relógio de inatividade do diálogo (spec agent-inactivity, design D2/D3): `last_agent_reply_at`
 * marca a última resposta entregue pelo agente e `inactivity_step` os degraus já cumpridos. Toda
 * operação filtra por `tenantId` + `dialogId`.
 */
@Injectable()
export class InactivityClock {
  constructor(@Inject(DB) private readonly db: Database) {}

  /**
   * O agente respondeu ao cliente: a contagem recomeça do zero a partir de agora. Na reentrega de
   * uma resposta já enviada (`onlyIfNone`) só começa se não houver contagem: repetir não reabre os
   * degraus já cumpridos nem desloca o relógio.
   */
  async markAgentReplied(input: {
    tenantId: string;
    agentId: string;
    dialogId: string;
    now?: Date;
    onlyIfNone?: boolean;
  }): Promise<void> {
    const now = input.now ?? new Date();
    await this.db
      .insert(dialogState)
      .values({
        tenantId: input.tenantId,
        dialogId: input.dialogId,
        agentId: input.agentId,
        lastAgentReplyAt: now,
        inactivityStep: 0,
      })
      .onConflictDoUpdate({
        target: [dialogState.tenantId, dialogState.dialogId],
        set: { lastAgentReplyAt: now, inactivityStep: 0, updatedAt: now },
        ...(input.onlyIfNone && { setWhere: isNull(dialogState.lastAgentReplyAt) }),
      });
  }

  /** O cliente escreveu: zera a contagem. Só grava quando havia contagem em andamento. */
  async resetByCustomer(tenantId: string, dialogId: string): Promise<void> {
    await this.db
      .update(dialogState)
      .set({ lastAgentReplyAt: null, inactivityStep: 0, updatedAt: new Date() })
      .where(
        and(
          eq(dialogState.tenantId, tenantId),
          eq(dialogState.dialogId, dialogId),
          isNotNull(dialogState.lastAgentReplyAt),
        ),
      );
  }
}
