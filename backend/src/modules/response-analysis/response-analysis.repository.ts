import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { responseAnalysis } from '../../shared/database/schema/index';

export type StoredAnalysis = typeof responseAnalysis.$inferSelect;
export type NewAnalysis = typeof responseAnalysis.$inferInsert;

/**
 * Acesso à tabela `response_analysis` (spec agent-response-analysis). Toda leitura carrega
 * `tenantId` e `agentId`; expectativa e resultado voltam em claro (a coluna decifra) e nunca vão
 * a log.
 */
@Injectable()
export class ResponseAnalysisRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async find(
    tenantId: string,
    agentId: string,
    assistantMessageId: string,
    requestHash: string,
  ): Promise<StoredAnalysis | null> {
    const [row] = await this.db
      .select()
      .from(responseAnalysis)
      .where(
        and(
          eq(responseAnalysis.tenantId, tenantId),
          eq(responseAnalysis.agentId, agentId),
          eq(responseAnalysis.assistantMessageId, assistantMessageId),
          eq(responseAnalysis.requestHash, requestHash),
        ),
      );
    return row ?? null;
  }

  /** Análises da resposta, da mais nova para a mais antiga. */
  list(tenantId: string, agentId: string, assistantMessageId: string): Promise<StoredAnalysis[]> {
    return this.db
      .select()
      .from(responseAnalysis)
      .where(
        and(
          eq(responseAnalysis.tenantId, tenantId),
          eq(responseAnalysis.agentId, agentId),
          eq(responseAnalysis.assistantMessageId, assistantMessageId),
        ),
      )
      .orderBy(desc(responseAnalysis.createdAt));
  }

  /** Grava; a restrição única decide a corrida: quem perde recebe `null` (design D6). */
  async insert(entry: NewAnalysis): Promise<StoredAnalysis | null> {
    const [row] = await this.db
      .insert(responseAnalysis)
      .values(entry)
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  /** Desfaz a gravação quando o débito falhou: sem cobrança, sem resultado (design D5). */
  async remove(tenantId: string, id: string): Promise<void> {
    await this.db
      .delete(responseAnalysis)
      .where(and(eq(responseAnalysis.tenantId, tenantId), eq(responseAnalysis.id, id)));
  }
}
