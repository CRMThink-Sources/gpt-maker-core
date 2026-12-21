import { Inject, Injectable } from '@nestjs/common';
import type { GapReason, GapState } from '@gptmaker/contracts';
import { and, desc, eq, getTableColumns, inArray, isNull, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import {
  agent,
  aiModel,
  conversationMessage,
  training,
  unansweredQuestion,
} from '../../shared/database/schema/index';

export type GapRow = typeof unansweredQuestion.$inferSelect;

/** Lacuna lida da lista, com a data de leitura em texto para o cursor não perder precisão. */
export interface GapListRow extends GapRow {
  lastSeenText: string;
}

export interface NewGap {
  tenantId: string;
  agentId: string;
  dialogId: string;
  messageId: string;
  question: string;
  questionKey: string;
  reason: GapReason;
}

interface Cursor {
  at: string;
  id: string;
}

const encode = (cursor: Cursor) => Buffer.from(JSON.stringify(cursor)).toString('base64url');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:?\d{2})?)?$/;

function decode(raw: string | undefined): Cursor | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<Cursor>;
    // Cursor adulterado vira primeira página, em vez de erro de cast no Postgres.
    return typeof value.at === 'string' &&
      typeof value.id === 'string' &&
      TIMESTAMP.test(value.at) &&
      UUID.test(value.id)
      ? { at: value.at, id: value.id }
      : null;
  } catch {
    return null;
  }
}

/**
 * Acesso à tabela `unanswered_question` (spec agent-unanswered-questions). Toda consulta filtra
 * `tenant_id` e `agent_id`. A pergunta é decifrada pela própria coluna.
 */
@Injectable()
export class KnowledgeGapsRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Agente vivo do tenant e o provedor/capacidade do modelo dele; nada se o agente não é do tenant. */
  async findAgent(
    tenantId: string,
    agentId: string,
  ): Promise<
    | {
        id: string;
        provider: (typeof aiModel.$inferSelect)['provider'] | null;
        supportsTools: boolean | null;
      }
    | undefined
  > {
    const [row] = await this.db
      .select({ id: agent.id, provider: aiModel.provider, supportsTools: aiModel.supportsTools })
      .from(agent)
      .leftJoin(aiModel, eq(aiModel.id, agent.modelId))
      .where(
        and(eq(agent.id, agentId), eq(agent.tenantId, tenantId), sql`${agent.status} <> 'DELETED'`),
      );
    return row;
  }

  /**
   * Grava a lacuna. A mesma pergunta no mesmo diálogo só atualiza a data e a mensagem; o estado e o
   * motivo ficam como estavam (spec "Sem lacuna duplicada").
   */
  async upsert(gap: NewGap): Promise<void> {
    await this.db
      .insert(unansweredQuestion)
      .values({ ...gap, state: 'PENDENTE' })
      .onConflictDoUpdate({
        target: [
          unansweredQuestion.tenantId,
          unansweredQuestion.agentId,
          unansweredQuestion.dialogId,
          unansweredQuestion.questionKey,
        ],
        set: { lastSeenAt: sql`now()`, messageId: gap.messageId },
      });
  }

  async find(tenantId: string, agentId: string, id: string): Promise<GapRow | undefined> {
    const [row] = await this.db
      .select()
      .from(unansweredQuestion)
      .where(this.owned(tenantId, agentId, id));
    return row;
  }

  /** Página por cursor, da última ocorrência mais recente para a mais antiga. */
  async list(
    tenantId: string,
    agentId: string,
    state: GapState | 'TODAS',
    limit: number,
    cursor?: string,
  ): Promise<{ items: GapListRow[]; nextCursor: string | null }> {
    const position = decode(cursor);
    const rows = await this.db
      .select({
        ...getTableColumns(unansweredQuestion),
        lastSeenText: sql<string>`${unansweredQuestion.lastSeenAt}::text`,
      })
      .from(unansweredQuestion)
      .where(
        and(
          this.scope(tenantId, agentId),
          state === 'TODAS' ? undefined : eq(unansweredQuestion.state, state),
          position
            ? sql`(${unansweredQuestion.lastSeenAt}, ${unansweredQuestion.id}) < (${position.at}::timestamptz, ${position.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(unansweredQuestion.lastSeenAt), desc(unansweredQuestion.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor:
        rows.length > limit && last ? encode({ at: last.lastSeenText, id: last.id }) : null,
    };
  }

  /** As lacunas mais recentes do filtro, para a busca por texto (a pergunta é cifrada: filtra-se em memória). */
  async window(
    tenantId: string,
    agentId: string,
    state: GapState | 'TODAS',
    cap: number,
  ): Promise<GapRow[]> {
    return this.db
      .select()
      .from(unansweredQuestion)
      .where(
        and(
          this.scope(tenantId, agentId),
          state === 'TODAS' ? undefined : eq(unansweredQuestion.state, state),
        ),
      )
      .orderBy(desc(unansweredQuestion.lastSeenAt), desc(unansweredQuestion.id))
      .limit(cap);
  }

  async pendingCount(tenantId: string, agentId: string): Promise<number> {
    const [row] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(unansweredQuestion)
      .where(and(this.scope(tenantId, agentId), eq(unansweredQuestion.state, 'PENDENTE')));
    return row?.total ?? 0;
  }

  /**
   * Muda o estado só se a lacuna está num dos estados de partida (o `UPDATE` condicional evita
   * corrida entre dois cliques). Devolve a linha nova, ou `undefined` se a condição não valeu.
   */
  async transition(
    tenantId: string,
    agentId: string,
    id: string,
    from: GapState[],
    set: Partial<Pick<GapRow, 'state' | 'trainingId' | 'resolvedAt'>>,
  ): Promise<GapRow | undefined> {
    const [row] = await this.db
      .update(unansweredQuestion)
      .set(set)
      .where(and(this.owned(tenantId, agentId, id), inArray(unansweredQuestion.state, from)))
      .returning();
    return row;
  }

  /** Treinamento de texto, não removido, do mesmo tenant e agente (não se resolve apontando para o de outro). */
  async isTextTraining(tenantId: string, agentId: string, trainingId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: training.id })
      .from(training)
      .where(
        and(
          eq(training.id, trainingId),
          eq(training.tenantId, tenantId),
          eq(training.agentId, agentId),
          eq(training.type, 'TEXT'),
          isNull(training.deletedAt),
        ),
      );
    return Boolean(row);
  }

  /** Dos ids dados, os treinamentos que ainda existem (o atalho "Ver treinamento" some com o removido). */
  async existingTrainings(tenantId: string, agentId: string, ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.db
      .select({ id: training.id })
      .from(training)
      .where(
        and(
          eq(training.tenantId, tenantId),
          eq(training.agentId, agentId),
          inArray(training.id, ids),
          isNull(training.deletedAt),
        ),
      );
    return new Set(rows.map((row) => row.id));
  }

  /** Dos diálogos dados, os que ainda têm histórico (o "Ver conversa" some quando a retenção o apagou). */
  async existingDialogs(
    tenantId: string,
    agentId: string,
    dialogIds: string[],
  ): Promise<Set<string>> {
    if (dialogIds.length === 0) return new Set();
    const keys = dialogIds.map((dialogId) => `${tenantId}:${dialogId}`);
    const rows = await this.db
      .selectDistinct({ key: conversationMessage.dialogKey })
      .from(conversationMessage)
      .where(
        and(
          eq(conversationMessage.tenantId, tenantId),
          eq(conversationMessage.agentId, agentId),
          inArray(conversationMessage.dialogKey, keys),
        ),
      );
    const prefix = `${tenantId}:`;
    return new Set(rows.map((row) => row.key.slice(prefix.length)));
  }

  /**
   * Apaga em lote as lacunas criadas antes do corte, em qualquer estado. Intencionalmente sem
   * `tenant_id`: é a retenção global, e só o `KnowledgeGapsRetentionJob` a usa.
   */
  async purgeOlderThan(cutoff: Date, batch: number): Promise<number> {
    const result = await this.db.execute(sql`
      delete from unanswered_question
      where id in (
        select id from unanswered_question where created_at < ${cutoff} limit ${batch}
      )
    `);
    return result.rowCount ?? 0;
  }

  private scope(tenantId: string, agentId: string) {
    return and(eq(unansweredQuestion.tenantId, tenantId), eq(unansweredQuestion.agentId, agentId));
  }

  private owned(tenantId: string, agentId: string, id: string) {
    return and(this.scope(tenantId, agentId), eq(unansweredQuestion.id, id));
  }
}
