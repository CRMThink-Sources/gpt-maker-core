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

/** Mensagem recém-gravada: o rastro da resposta se liga ao id da do assistente. */
export interface AppendedMessage {
  id: string;
  role: HistoryRole;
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
  ): Promise<AppendedMessage[]> {
    if (messages.length === 0) return [];
    // Mesmo `created_at` quebraria a ordem dentro do par pergunta/resposta: espaça em 1 ms.
    const base = Date.now();
    return this.db
      .insert(conversationMessage)
      .values(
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
      )
      .returning({ id: conversationMessage.id, role: conversationMessage.role });
  }

  /**
   * Guarda o nome do contato do diálogo (spec agent-chats, design D9): só o nome, sem tocar nas
   * demais colunas de `dialog_state`. A coluna cifra o valor.
   */
  async saveContactName(
    tenantId: string,
    agentId: string,
    dialogId: string,
    name: string,
  ): Promise<void> {
    await this.db
      .insert(dialogState)
      .values({ tenantId, agentId, dialogId, contactName: name })
      .onConflictDoUpdate({
        target: [dialogState.tenantId, dialogState.dialogId],
        set: { contactName: name },
      });
  }

  /**
   * Apaga o nome dos diálogos que ficaram sem nenhuma mensagem (a retenção levou a última). O resto
   * do `dialog_state` (humano ativo, sessão, chat do GPTMaker) não é tocado. Devolve quantos saíram.
   */
  async clearOrphanContactNames(): Promise<number> {
    const result = await this.db.execute(sql`
      update dialog_state ds
      set contact_name = null
      where ds.contact_name is not null
        and not exists (
          select 1 from conversation_message cm
          where cm.tenant_id = ds.tenant_id
            and cm.agent_id = ds.agent_id
            and cm.dialog_key = ds.tenant_id::text || ':' || ds.dialog_id
        )
    `);
    return result.rowCount ?? 0;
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
