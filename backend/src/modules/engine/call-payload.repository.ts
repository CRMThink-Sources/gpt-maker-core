import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { engineCallPayload } from '../../shared/database/schema/index';
import { pack, unpack, type CapturedCall } from './call-payload';

export interface StoredCallPayload {
  truncated: boolean;
  errorKind: string | null;
  request: unknown;
  response: unknown;
}

/**
 * Acesso a `engine_call_payload` (spec engine-call-payload). O conteúdo é texto de conversa: só
 * sai pela leitura do backoffice (auditada) e nunca vai a log. Toda leitura carrega tenant e agente.
 */
@Injectable()
export class CallPayloadRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Nova tentativa da mesma mensagem sobrescreve a posição: vale a última. */
  async saveAll(
    tenantId: string,
    agentId: string,
    messageId: string,
    calls: readonly CapturedCall[],
  ): Promise<void> {
    if (calls.length === 0) return;
    const values = calls.map((call) => ({
      tenantId,
      agentId,
      messageId,
      callIndex: call.index,
      request: pack(call.request),
      response: call.response === null ? null : pack(call.response),
      truncated: call.truncated,
      errorKind: call.errorKind,
    }));
    await this.db
      .insert(engineCallPayload)
      .values(values)
      .onConflictDoUpdate({
        target: [
          engineCallPayload.tenantId,
          engineCallPayload.messageId,
          engineCallPayload.callIndex,
        ],
        set: {
          request: sql`excluded.request`,
          response: sql`excluded.response`,
          truncated: sql`excluded.truncated`,
          errorKind: sql`excluded.error_kind`,
          createdAt: new Date(),
        },
      });
  }

  /** `null` = nunca gravado ou já apagado pela retenção. */
  async find(
    tenantId: string,
    agentId: string,
    messageId: string,
    callIndex: number,
  ): Promise<StoredCallPayload | null> {
    const [row] = await this.db
      .select()
      .from(engineCallPayload)
      .where(
        and(
          eq(engineCallPayload.tenantId, tenantId),
          eq(engineCallPayload.agentId, agentId),
          eq(engineCallPayload.messageId, messageId),
          eq(engineCallPayload.callIndex, callIndex),
        ),
      )
      .limit(1);
    if (!row) return null;
    return {
      truncated: row.truncated,
      errorKind: row.errorKind,
      request: unpack(row.request),
      response: row.response === null ? null : unpack(row.response),
    };
  }

  /** Retenção própria: apaga em lote o conteúdo mais antigo que o corte. */
  async deleteOlderThan(cutoff: Date, batch: number): Promise<number> {
    const result = await this.db.execute(sql`
      delete from engine_call_payload
      where id in (
        select id from engine_call_payload
        where created_at < ${cutoff}
        order by created_at
        limit ${batch}
      )
    `);
    return result.rowCount ?? 0;
  }
}
