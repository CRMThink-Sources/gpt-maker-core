import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { dialogState } from '../../shared/database/schema/index';

/**
 * Janela em que um `ONIMBOTV2JOINCHAT` repetido não move o início da sessão (design D2): o evento
 * não traz horário, então a reentrega imediata do Bitrix é tratada pelo tempo desde a última marca.
 */
export const SESSION_DEBOUNCE_MS = 60_000;

/**
 * Sessão do diálogo da Linha Aberta (spec internal-engine, "Sessão do diálogo delimita o
 * histórico"). O Bitrix reaproveita o `dialogId` ao reabrir a conversa; o motor interno só usa o
 * histórico a partir do início da sessão atual, e nada é apagado.
 */
@Injectable()
export class DialogSession {
  constructor(@Inject(DB) private readonly db: Database) {}

  /**
   * Marca o início de uma sessão agora. Idempotente: só avança a marca quando ela não existe ou
   * é mais antiga que `SESSION_DEBOUNCE_MS`; nunca recua. Não mexe em `human_active`. Devolve se a
   * marca mudou.
   */
  async start(input: {
    tenantId: string;
    agentId: string;
    dialogId: string;
    now?: Date;
  }): Promise<boolean> {
    const now = input.now ?? new Date();
    const limit = new Date(now.getTime() - SESSION_DEBOUNCE_MS);
    const rows = await this.db
      .insert(dialogState)
      .values({
        tenantId: input.tenantId,
        dialogId: input.dialogId,
        agentId: input.agentId,
        sessionStartedAt: now,
      })
      .onConflictDoUpdate({
        target: [dialogState.tenantId, dialogState.dialogId],
        set: { sessionStartedAt: now, updatedAt: now },
        setWhere: sql`${dialogState.sessionStartedAt} is null or ${dialogState.sessionStartedAt} < ${limit}`,
      })
      .returning({ tenantId: dialogState.tenantId });
    return rows.length > 0;
  }
}
