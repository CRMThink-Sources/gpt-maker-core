import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import {
  agent,
  aiModel,
  conversationMessage,
  dialogState,
  engineUsage,
  training,
} from '../../shared/database/schema/index';

/** Posição de uma página: `created_at` como texto do banco (microssegundos) e o desempate. */
interface Position {
  at: string;
  key: string;
}

export interface DialogRow {
  dialogId: string;
  lastAt: Date;
  /** `last_at` como o banco o escreve: vai no cursor sem perder os microssegundos. */
  lastAtText: string;
  messageCount: number;
}

export interface MessageRow {
  id: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
  createdAt: Date;
  createdAtText: string;
}

export interface DialogPage {
  items: DialogRow[];
  nextCursor: string | null;
}

export interface MessagePage {
  /** Da mais nova para a mais antiga, como lidas; o serviço inverte para a tela. */
  items: MessageRow[];
  nextCursor: string | null;
  /** Limite superior desta página no tempo (o cursor recebido); nulo na primeira página. */
  before: string | null;
}

export interface TrainingLabel {
  type: 'TEXT' | 'WEBSITE' | 'VIDEO' | 'DOCUMENT';
  documentName: string | null;
  url: string | null;
  content: string | null;
}

const encode = (position: Position) =>
  Buffer.from(`${position.at}|${position.key}`, 'utf8').toString('base64url');

const UUID_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decode(cursor: string | undefined): Position | null {
  if (!cursor) return null;
  const text = Buffer.from(cursor, 'base64url').toString('utf8');
  const split = text.indexOf('|');
  if (split <= 0) return null;
  const at = text.slice(0, split);
  // O texto vira parâmetro `::timestamptz`: só aceita o formato que o próprio banco escreve.
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2})?$/.test(at)
    ? { at, key: text.slice(split + 1) }
    : null;
}

/**
 * Leituras das conversas do motor interno (spec agent-chats). Toda consulta carrega `tenantId` e
 * `agentId`; o `dialogKey` é `tenantId:dialogId`, então um diálogo de outro tenant não existe aqui.
 * Só `USER` e `ASSISTANT`: o papel `TOOL` é contexto do modelo, não conversa.
 */
@Injectable()
export class ChatsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Agente do tenant com o provedor do modelo; ausente, de outro tenant ou removido ⇒ `undefined`. */
  async findAgent(
    tenantId: string,
    agentId: string,
  ): Promise<
    { id: string; provider: (typeof aiModel.$inferSelect)['provider'] | null } | undefined
  > {
    const [row] = await this.db
      .select({ id: agent.id, provider: aiModel.provider })
      .from(agent)
      .leftJoin(aiModel, eq(aiModel.id, agent.modelId))
      .where(
        and(eq(agent.id, agentId), eq(agent.tenantId, tenantId), sql`${agent.status} <> 'DELETED'`),
      );
    return row;
  }

  /**
   * Diálogos reais do agente, do que teve mensagem mais recente para o mais antigo. O chat de teste
   * (`t-…`) fica de fora. A página seguinte parte do cursor devolvido.
   */
  async listDialogs(
    tenantId: string,
    agentId: string,
    limit: number,
    cursor?: string,
  ): Promise<DialogPage> {
    const prefix = `${tenantId}:`;
    const position = decode(cursor);
    const after = position
      ? sql`having (max(cm.created_at), cm.dialog_key) < (${position.at}::timestamptz, ${position.key})`
      : sql``;
    const result = await this.db.execute(sql`
      select
        substr(cm.dialog_key, ${prefix.length + 1}) as dialog_id,
        max(cm.created_at) as last_at,
        max(cm.created_at)::text as last_at_text,
        count(*)::int as message_count
      from conversation_message cm
      where cm.tenant_id = ${tenantId}
        and cm.agent_id = ${agentId}
        and cm.role in ('USER', 'ASSISTANT')
        and left(cm.dialog_key, ${prefix.length}) = ${prefix}
        and substr(cm.dialog_key, ${prefix.length + 1}) not like 't-%'
      group by cm.dialog_key
      ${after}
      order by max(cm.created_at) desc, cm.dialog_key desc
      limit ${limit + 1}
    `);
    const rows = (
      result.rows as Array<{
        dialog_id: string;
        last_at: Date | string;
        last_at_text: string;
        message_count: number;
      }>
    ).map((row): DialogRow => ({
      dialogId: row.dialog_id,
      // `execute` devolve o timestamp como texto ou `Date`, conforme o driver.
      lastAt: new Date(row.last_at),
      lastAtText: row.last_at_text,
      messageCount: Number(row.message_count),
    }));
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page,
      nextCursor:
        rows.length > limit && last
          ? encode({ at: last.lastAtText, key: `${prefix}${last.dialogId}` })
          : null,
    };
  }

  /** Nome do contato de cada diálogo (decifrado pela coluna). Diálogo sem nome fica de fora. */
  async contactNames(tenantId: string, dialogIds: string[]): Promise<Map<string, string>> {
    if (dialogIds.length === 0) return new Map();
    const rows = await this.db
      .select({ dialogId: dialogState.dialogId, name: dialogState.contactName })
      .from(dialogState)
      .where(and(eq(dialogState.tenantId, tenantId), inArray(dialogState.dialogId, dialogIds)));
    return new Map(rows.flatMap((row) => (row.name ? [[row.dialogId, row.name] as const] : [])));
  }

  /** Mensagens do diálogo da mais nova para a mais antiga, `limit` por página. */
  async messages(
    tenantId: string,
    agentId: string,
    dialogKey: string,
    limit: number,
    cursor?: string,
  ): Promise<MessagePage> {
    const decoded = decode(cursor);
    // A chave do cursor de mensagens é o id (uuid): outro formato é cursor inválido, não erro de cast.
    const position = decoded && UUID_KEY.test(decoded.key) ? decoded : null;
    const conditions = [
      eq(conversationMessage.tenantId, tenantId),
      eq(conversationMessage.agentId, agentId),
      eq(conversationMessage.dialogKey, dialogKey),
      inArray(conversationMessage.role, ['USER', 'ASSISTANT']),
    ];
    if (position) {
      conditions.push(
        sql`(${conversationMessage.createdAt}, ${conversationMessage.id}) < (${position.at}::timestamptz, ${position.key}::uuid)`,
      );
    }
    const rows = await this.db
      .select({
        id: conversationMessage.id,
        role: conversationMessage.role,
        content: conversationMessage.content,
        createdAt: conversationMessage.createdAt,
        createdAtText: sql<string>`${conversationMessage.createdAt}::text`,
      })
      .from(conversationMessage)
      .where(and(...conditions))
      .orderBy(sql`${conversationMessage.createdAt} desc`, sql`${conversationMessage.id} desc`)
      .limit(limit + 1);

    const page = rows.slice(0, limit) as MessageRow[];
    const last = page.at(-1);
    return {
      items: page,
      nextCursor:
        rows.length > limit && last ? encode({ at: last.createdAtText, key: last.id }) : null,
      before: position?.at ?? null,
    };
  }

  /**
   * A resposta do agente e as `limit` mensagens de conversa que vieram antes dela, em ordem
   * cronológica (spec agent-response-analysis). Filtra tenant, agente e diálogo; resposta que não
   * é do assistente ou de outro diálogo ⇒ `null`.
   */
  async replyWithContext(
    tenantId: string,
    agentId: string,
    dialogKey: string,
    messageId: string,
    limit: number,
  ): Promise<{ reply: MessageRow; before: MessageRow[] } | null> {
    const scope = [
      eq(conversationMessage.tenantId, tenantId),
      eq(conversationMessage.agentId, agentId),
      eq(conversationMessage.dialogKey, dialogKey),
    ];
    const columns = {
      id: conversationMessage.id,
      role: conversationMessage.role,
      content: conversationMessage.content,
      createdAt: conversationMessage.createdAt,
      createdAtText: sql<string>`${conversationMessage.createdAt}::text`,
    };
    const [reply] = await this.db
      .select(columns)
      .from(conversationMessage)
      .where(
        and(
          ...scope,
          eq(conversationMessage.id, messageId),
          eq(conversationMessage.role, 'ASSISTANT'),
        ),
      );
    if (!reply) return null;
    const before = await this.db
      .select(columns)
      .from(conversationMessage)
      .where(
        and(
          ...scope,
          inArray(conversationMessage.role, ['USER', 'ASSISTANT']),
          sql`(${conversationMessage.createdAt}, ${conversationMessage.id}) < (${reply.createdAtText}::timestamptz, ${reply.id}::uuid)`,
        ),
      )
      .orderBy(sql`${conversationMessage.createdAt} desc`, sql`${conversationMessage.id} desc`)
      .limit(limit);
    return { reply: reply as MessageRow, before: (before as MessageRow[]).reverse() };
  }

  /** A mensagem é do assistente, do diálogo, do agente e do tenant? Só então o rastro é lido. */
  async hasAssistantMessage(
    tenantId: string,
    agentId: string,
    dialogKey: string,
    messageId: string,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ id: conversationMessage.id })
      .from(conversationMessage)
      .where(
        and(
          eq(conversationMessage.id, messageId),
          eq(conversationMessage.tenantId, tenantId),
          eq(conversationMessage.agentId, agentId),
          eq(conversationMessage.dialogKey, dialogKey),
          eq(conversationMessage.role, 'ASSISTANT'),
        ),
      );
    return row !== undefined;
  }

  /**
   * Consumo medido da resposta (`engine_usage`, chave `message_id` do rastro) com o id do modelo no
   * OpenRouter. Filtra tenant e agente; sem registro (antes do recurso, teste ou worker ainda não
   * gravou), `null`. Os `numeric` voltam como texto do driver.
   */
  async usageOf(
    tenantId: string,
    agentId: string,
    messageId: string,
  ): Promise<{
    model: string;
    promptTokens: number;
    completionTokens: number;
    embeddingTokens: number;
    estimatedCostUsd: number;
    reportedCostUsd: number | null;
  } | null> {
    const [row] = await this.db
      .select({
        model: aiModel.openrouterModelId,
        displayName: aiModel.displayName,
        promptTokens: engineUsage.promptTokens,
        completionTokens: engineUsage.completionTokens,
        embeddingTokens: engineUsage.embeddingTokens,
        estimatedCostUsd: engineUsage.estimatedCostUsd,
        reportedCostUsd: engineUsage.reportedCostUsd,
      })
      .from(engineUsage)
      .innerJoin(aiModel, eq(aiModel.id, engineUsage.modelId))
      .where(
        and(
          eq(engineUsage.tenantId, tenantId),
          eq(engineUsage.agentId, agentId),
          eq(engineUsage.messageId, messageId),
        ),
      );
    if (!row) return null;
    return {
      model: row.model ?? row.displayName,
      promptTokens: row.promptTokens,
      completionTokens: row.completionTokens,
      embeddingTokens: row.embeddingTokens,
      estimatedCostUsd: Number(row.estimatedCostUsd),
      reportedCostUsd: row.reportedCostUsd === null ? null : Number(row.reportedCostUsd),
    };
  }

  /** Treinamentos ainda existentes (não removidos) entre os ids; os que faltam foram apagados. */
  async trainings(
    tenantId: string,
    agentId: string,
    ids: string[],
  ): Promise<Map<string, TrainingLabel>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db
      .select({
        id: training.id,
        type: training.type,
        documentName: training.documentName,
        url: training.url,
        content: training.content,
        deletedAt: training.deletedAt,
      })
      .from(training)
      .where(
        and(
          eq(training.tenantId, tenantId),
          eq(training.agentId, agentId),
          inArray(training.id, ids),
        ),
      );
    return new Map(
      rows.flatMap((row) =>
        row.deletedAt
          ? []
          : [
              [
                row.id,
                {
                  type: row.type,
                  documentName: row.documentName,
                  url: row.url,
                  content: row.content,
                },
              ] as const,
            ],
      ),
    );
  }
}
