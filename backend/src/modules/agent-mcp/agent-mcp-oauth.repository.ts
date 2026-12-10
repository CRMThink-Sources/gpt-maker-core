import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNotNull, lt, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { agentMcpOauth } from '../../shared/database/schema/index';

export type McpOAuthRow = typeof agentMcpOauth.$inferSelect;
export type McpOAuthPatch = Partial<
  Omit<typeof agentMcpOauth.$inferInsert, 'id' | 'connectionId' | 'tenantId' | 'createdAt'>
>;

/**
 * Estado do OAuth das conexões locais (spec engine-mcp-oauth, design D7). Tudo que é segredo já
 * sai e entra cifrado pelas colunas; o `state` só existe como hash. O callback não tem sessão:
 * `consumeState` acha o fluxo só pelo hash e o tenant vem da linha achada, nunca da requisição.
 */
@Injectable()
export class AgentMcpOAuthRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Cria a linha vazia da conexão, se ainda não existir, e a devolve. */
  async ensure(tenantId: string, connectionId: string): Promise<McpOAuthRow> {
    await this.db
      .insert(agentMcpOauth)
      .values({ tenantId, connectionId })
      .onConflictDoNothing({ target: agentMcpOauth.connectionId });
    const row = await this.find(tenantId, connectionId);
    return row!;
  }

  async find(tenantId: string, connectionId: string): Promise<McpOAuthRow | undefined> {
    const [row] = await this.db
      .select()
      .from(agentMcpOauth)
      .where(
        and(eq(agentMcpOauth.tenantId, tenantId), eq(agentMcpOauth.connectionId, connectionId)),
      );
    return row;
  }

  async patch(tenantId: string, connectionId: string, patch: McpOAuthPatch): Promise<void> {
    await this.db
      .update(agentMcpOauth)
      .set(patch)
      .where(
        and(eq(agentMcpOauth.tenantId, tenantId), eq(agentMcpOauth.connectionId, connectionId)),
      );
  }

  /**
   * Consome o `state` de forma atômica: só um retorno simultâneo ganha (spec "Retornos
   * simultâneos"). Vale uma vez, antes de expirar. O verificador PKCE continua na linha até o fim
   * da troca do `code`; quem chama o apaga em seguida.
   */
  async consumeState(stateHash: string): Promise<McpOAuthRow | undefined> {
    const [row] = await this.db
      .update(agentMcpOauth)
      .set({ consumed: true })
      .where(
        and(
          eq(agentMcpOauth.stateHash, stateHash),
          eq(agentMcpOauth.consumed, false),
          sql`${agentMcpOauth.stateExpiresAt} > now()`,
        ),
      )
      .returning();
    return row;
  }

  /** Fim de um fluxo: some o verificador e o `state`; tokens e cliente registrado ficam. */
  async clearFlow(tenantId: string, connectionId: string): Promise<void> {
    await this.patch(tenantId, connectionId, {
      codeVerifierEncrypted: null,
      stateHash: null,
      stateExpiresAt: null,
    });
  }

  /** Limpeza do worker: verificador e `state` de fluxos que expiraram sem concluir. */
  async clearExpiredFlows(): Promise<number> {
    const rows = await this.db
      .update(agentMcpOauth)
      .set({ codeVerifierEncrypted: null, stateHash: null, stateExpiresAt: null })
      .where(and(isNotNull(agentMcpOauth.stateHash), lt(agentMcpOauth.stateExpiresAt, sql`now()`)))
      .returning({ id: agentMcpOauth.id });
    return rows.length;
  }

  async deleteByConnection(tenantId: string, connectionId: string): Promise<void> {
    await this.db
      .delete(agentMcpOauth)
      .where(
        and(eq(agentMcpOauth.tenantId, tenantId), eq(agentMcpOauth.connectionId, connectionId)),
      );
  }
}
