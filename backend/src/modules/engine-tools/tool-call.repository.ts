import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, gte, lt, sql, type SQL } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { engineToolCall } from '../../shared/database/schema/index';
import type { ToolKind, ToolOutcome } from './tool-metrics';

/** Registro de uma ferramenta executada: só metadados, nunca argumentos nem retorno (design D1). */
export interface ToolCallEntry {
  tenantId: string;
  agentId: string;
  kind: ToolKind;
  /** Nulo quando a ferramenta não existe: o nome que o modelo inventou não é gravado (D2). */
  toolName: string | null;
  outcome: ToolOutcome;
  durationMs: number;
  source: 'channel' | 'test';
  messageId: string;
}

export interface ToolCallFilter {
  tenantId: string;
  agentId: string;
  from: Date;
  to: Date;
  kind?: string;
  outcome?: string;
  source?: string;
}

export interface ToolCallRow {
  id: string;
  createdAt: Date;
  kind: string;
  toolName: string | null;
  outcome: string;
  durationMs: number;
  source: string;
  messageId: string;
}

export interface ToolCallSummaryRow {
  kind: string;
  outcome: string;
  count: number;
  avgMs: number;
}

export interface ToolCallPage {
  items: ToolCallRow[];
  nextCursor: string | null;
}

/** Acesso à tabela `engine_tool_call`. Toda leitura carrega `tenantId` e `agentId`. */
@Injectable()
export class ToolCallRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async record(entry: ToolCallEntry): Promise<void> {
    await this.db.insert(engineToolCall).values(entry);
  }

  /**
   * Chamadas do agente, da mais nova para a mais antiga. O cursor leva o `created_at` como texto
   * do banco (microssegundos) e o id: o `Date` do JavaScript só guarda milissegundos e repetiria
   * ou pularia linhas do mesmo instante.
   */
  async list(filter: ToolCallFilter, limit: number, cursor?: string): Promise<ToolCallPage> {
    const conditions = this.conditions(filter);
    const position = cursor ? decodeCursor(cursor) : null;
    if (position) {
      conditions.push(
        sql`(${engineToolCall.createdAt}, ${engineToolCall.id}) < (${position.at}::timestamptz, ${position.id}::uuid)`,
      );
    }
    const rows = await this.db
      .select({
        id: engineToolCall.id,
        createdAt: engineToolCall.createdAt,
        createdAtText: sql<string>`${engineToolCall.createdAt}::text`,
        kind: engineToolCall.kind,
        toolName: engineToolCall.toolName,
        outcome: engineToolCall.outcome,
        durationMs: engineToolCall.durationMs,
        source: engineToolCall.source,
        messageId: engineToolCall.messageId,
      })
      .from(engineToolCall)
      .where(and(...conditions))
      .orderBy(desc(engineToolCall.createdAt), desc(engineToolCall.id))
      .limit(limit + 1);

    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map(({ createdAtText: _text, ...row }) => row),
      nextCursor: rows.length > limit && last ? encodeCursor(last.createdAtText, last.id) : null,
    };
  }

  /** Total por origem e resultado na mesma janela e filtros da lista. */
  async summary(filter: ToolCallFilter): Promise<ToolCallSummaryRow[]> {
    const rows = await this.db
      .select({
        kind: engineToolCall.kind,
        outcome: engineToolCall.outcome,
        count: count(),
        avgMs: sql<string>`coalesce(avg(${engineToolCall.durationMs}), 0)`,
      })
      .from(engineToolCall)
      .where(and(...this.conditions(filter)))
      .groupBy(engineToolCall.kind, engineToolCall.outcome)
      .orderBy(engineToolCall.kind, engineToolCall.outcome);
    return rows.map((row) => ({
      kind: row.kind,
      outcome: row.outcome,
      count: Number(row.count),
      avgMs: Math.round(Number(row.avgMs)),
    }));
  }

  /** Apaga até `batch` registros anteriores a `cutoff` e devolve quantos (job de retenção, D6). */
  async purgeOlderThan(cutoff: Date, batch: number): Promise<number> {
    const result = await this.db.execute(sql`
      delete from ${engineToolCall}
      where ${engineToolCall.id} in (
        select ${engineToolCall.id} from ${engineToolCall}
        where ${engineToolCall.createdAt} < ${cutoff.toISOString()}::timestamptz
        order by ${engineToolCall.createdAt}
        limit ${batch}
      )
    `);
    return result.rowCount ?? 0;
  }

  private conditions(filter: ToolCallFilter): SQL[] {
    const conditions: SQL[] = [
      eq(engineToolCall.tenantId, filter.tenantId),
      eq(engineToolCall.agentId, filter.agentId),
      gte(engineToolCall.createdAt, filter.from),
      lt(engineToolCall.createdAt, filter.to),
    ];
    if (filter.kind) conditions.push(eq(engineToolCall.kind, filter.kind));
    if (filter.outcome) conditions.push(eq(engineToolCall.outcome, filter.outcome));
    if (filter.source) conditions.push(eq(engineToolCall.source, filter.source));
    return conditions;
  }
}

function encodeCursor(at: string, id: string): string {
  return Buffer.from(JSON.stringify({ at, id })).toString('base64url');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}(:\d{2})?$/;

/** Cursor adulterado ou antigo vale como primeira página, nunca como erro de banco. */
function decodeCursor(cursor: string): { at: string; id: string } | null {
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      at?: unknown;
      id?: unknown;
    };
    if (typeof value.at !== 'string' || typeof value.id !== 'string') return null;
    if (!TIMESTAMP.test(value.at) || !UUID.test(value.id)) return null;
    return { at: value.at, id: value.id };
  } catch {
    return null;
  }
}
