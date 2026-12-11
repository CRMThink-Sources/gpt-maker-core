import { Inject, Injectable } from '@nestjs/common';
import type { ChatFailureReason, ChatFailureToolView, TraceRoundView } from '@gptmaker/contracts';
import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { engineFailureTrace } from '../../shared/database/schema/index';

export interface FailureEntry {
  tenantId: string;
  agentId: string;
  dialogKey: string;
  /** O `messageIdOf` do canal: a mesma chave em todas as tentativas da mensagem. */
  messageId: string;
  reason: ChatFailureReason;
  rounds: TraceRoundView[];
  tools: ChatFailureToolView[];
}

export interface StoredFailure {
  id: string;
  createdAt: Date;
  reason: ChatFailureReason;
  attempts: number;
  rounds: TraceRoundView[];
  tools: ChatFailureToolView[];
  handedOff: boolean;
}

/**
 * Acesso a `engine_failure_trace` (spec engine-call-trace). Toda leitura carrega `tenantId` e
 * `agentId`; os registros não têm texto de conversa.
 */
@Injectable()
export class EngineFailureRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Uma linha por mensagem: nova tentativa da mesma mensagem soma `attempts` e troca o detalhe. */
  async record(entry: FailureEntry): Promise<void> {
    await this.db
      .insert(engineFailureTrace)
      .values(entry)
      .onConflictDoUpdate({
        target: [engineFailureTrace.tenantId, engineFailureTrace.messageId],
        set: {
          reason: entry.reason,
          rounds: entry.rounds,
          tools: entry.tools,
          attempts: sql`${engineFailureTrace.attempts} + 1`,
          updatedAt: new Date(),
        },
      });
  }

  /**
   * O canal transferiu o diálogo por causa desta mensagem. Só marca registro que já existe: falha
   * de outro motor ou fora do rastro não vira registro aqui. Devolve se marcou alguma linha.
   */
  async markHandedOff(tenantId: string, messageId: string, at = new Date()): Promise<boolean> {
    const rows = await this.db
      .update(engineFailureTrace)
      .set({ handedOff: true, handedOffAt: at })
      .where(
        and(eq(engineFailureTrace.tenantId, tenantId), eq(engineFailureTrace.messageId, messageId)),
      )
      .returning({ id: engineFailureTrace.id });
    return rows.length > 0;
  }

  /**
   * Falhas do diálogo no intervalo [from, to) (limites nulos = sem limite), mais antigas primeiro.
   * Sempre pelo tenant e pelo agente do diálogo.
   */
  async inRange(
    tenantId: string,
    agentId: string,
    dialogKey: string,
    from: Date | null,
    to: Date | null,
  ): Promise<StoredFailure[]> {
    return this.db
      .select({
        id: engineFailureTrace.id,
        createdAt: engineFailureTrace.createdAt,
        reason: engineFailureTrace.reason,
        attempts: engineFailureTrace.attempts,
        rounds: engineFailureTrace.rounds,
        tools: engineFailureTrace.tools,
        handedOff: engineFailureTrace.handedOff,
      })
      .from(engineFailureTrace)
      .where(
        and(
          eq(engineFailureTrace.tenantId, tenantId),
          eq(engineFailureTrace.agentId, agentId),
          eq(engineFailureTrace.dialogKey, dialogKey),
          ...(from ? [gte(engineFailureTrace.createdAt, from)] : []),
          ...(to ? [lt(engineFailureTrace.createdAt, to)] : []),
        ),
      )
      .orderBy(asc(engineFailureTrace.createdAt));
  }

  /** `message_id` da mensagem de entrada da falha, para abrir o conteúdo das chamadas dela. */
  async messageIdOf(
    tenantId: string,
    agentId: string,
    dialogKey: string,
    failureId: string,
  ): Promise<string | null> {
    const [row] = await this.db
      .select({ messageId: engineFailureTrace.messageId })
      .from(engineFailureTrace)
      .where(
        and(
          eq(engineFailureTrace.id, failureId),
          eq(engineFailureTrace.tenantId, tenantId),
          eq(engineFailureTrace.agentId, agentId),
          eq(engineFailureTrace.dialogKey, dialogKey),
        ),
      )
      .limit(1);
    return row?.messageId ?? null;
  }

  /** Retenção: apaga em lote os registros mais antigos que o corte (mesma regra do histórico). */
  async deleteOlderThan(cutoff: Date, batch: number): Promise<number> {
    const result = await this.db.execute(sql`
      delete from engine_failure_trace
      where id in (
        select id from engine_failure_trace
        where created_at < ${cutoff}
        order by created_at
        limit ${batch}
      )
    `);
    return result.rowCount ?? 0;
  }
}
