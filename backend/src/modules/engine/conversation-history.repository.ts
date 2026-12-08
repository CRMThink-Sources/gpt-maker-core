import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { conversationMessage, dialogState } from '../../shared/database/schema/index';

export type HistoryRole = 'USER' | 'ASSISTANT' | 'TOOL';

export interface HistoryMessage {
  role: HistoryRole;
  content: string;
  /** JSON das chamadas de ferramenta (só a change de ferramentas preenche). */
  toolCalls?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
}

export interface StoredHistoryMessage extends HistoryMessage {
  id: string;
  createdAt: Date;
}

/** Acesso ao histórico do motor interno. Toda leitura e escrita carrega o `tenantId` (D9). */
@Injectable()
export class ConversationHistoryRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async append(
    tenantId: string,
    agentId: string,
    dialogKey: string,
    messages: HistoryMessage[],
  ): Promise<void> {
    if (messages.length === 0) return;
    // Mesmo `created_at` quebraria a ordem dentro do par pergunta/resposta: espaça em 1 ms.
    const base = Date.now();
    await this.db.insert(conversationMessage).values(
      messages.map((m, index) => ({
        tenantId,
        agentId,
        dialogKey,
        role: m.role,
        content: m.content,
        toolCalls: m.toolCalls ?? null,
        inputTokens: m.inputTokens ?? null,
        outputTokens: m.outputTokens ?? null,
        createdAt: new Date(base + index),
      })),
    );
  }

  /**
   * As `limit` mensagens mais recentes do diálogo, da mais nova para a mais antiga. `since` limita
   * à sessão atual (spec internal-engine, "Sessão do diálogo"); `roles` separa a conversa
   * (USER/ASSISTANT) dos resultados de ferramenta (TOOL).
   */
  async recent(
    tenantId: string,
    agentId: string,
    dialogKey: string,
    limit: number,
    options: { since?: Date | null; roles?: HistoryRole[] } = {},
  ): Promise<StoredHistoryMessage[]> {
    const rows = await this.db
      .select()
      .from(conversationMessage)
      .where(
        and(
          eq(conversationMessage.tenantId, tenantId),
          eq(conversationMessage.agentId, agentId),
          eq(conversationMessage.dialogKey, dialogKey),
          inArray(conversationMessage.role, options.roles ?? ['USER', 'ASSISTANT']),
          options.since ? gte(conversationMessage.createdAt, options.since) : undefined,
        ),
      )
      .orderBy(desc(conversationMessage.createdAt), desc(conversationMessage.id))
      .limit(limit);
    return rows.map((row) => ({
      id: row.id,
      role: row.role,
      content: row.content,
      toolCalls: row.toolCalls,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      createdAt: row.createdAt,
    }));
  }

  /** Início da sessão atual do diálogo; `null` quando nunca houve `JOINCHAT` (histórico inteiro). */
  async sessionStart(tenantId: string, dialogId: string): Promise<Date | null> {
    const [row] = await this.db
      .select({ at: dialogState.sessionStartedAt })
      .from(dialogState)
      .where(and(eq(dialogState.tenantId, tenantId), eq(dialogState.dialogId, dialogId)));
    return row?.at ?? null;
  }

  /** Apaga até `batch` mensagens anteriores ao corte; devolve quantas saíram. */
  async deleteOlderThan(cutoff: Date, batch: number): Promise<number> {
    const result = await this.db.execute(sql`
      delete from conversation_message
      where id in (
        select id from conversation_message
        where created_at < ${cutoff}
        order by created_at
        limit ${batch}
      )
    `);
    return result.rowCount ?? 0;
  }
}
