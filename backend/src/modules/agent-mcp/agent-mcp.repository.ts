import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { agentMcpConnection } from '../../shared/database/schema/index';

export type McpConnectionRow = typeof agentMcpConnection.$inferSelect;
export type NewMcpConnection = Omit<
  typeof agentMcpConnection.$inferInsert,
  'id' | 'tenantId' | 'agentId' | 'createdAt' | 'updatedAt'
>;
export type McpConnectionPatch = Partial<NewMcpConnection>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Toda consulta filtra por tenant e agente (spec agent-mcp-connections: isolamento). */
@Injectable()
export class AgentMcpRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  private scope(tenantId: string, agentId: string) {
    return and(eq(agentMcpConnection.tenantId, tenantId), eq(agentMcpConnection.agentId, agentId));
  }

  list(tenantId: string, agentId: string): Promise<McpConnectionRow[]> {
    return this.db
      .select()
      .from(agentMcpConnection)
      .where(this.scope(tenantId, agentId))
      .orderBy(asc(agentMcpConnection.createdAt), asc(agentMcpConnection.id));
  }

  async find(tenantId: string, agentId: string, id: string): Promise<McpConnectionRow | undefined> {
    if (!UUID.test(id)) return undefined;
    const [row] = await this.db
      .select()
      .from(agentMcpConnection)
      .where(and(this.scope(tenantId, agentId), eq(agentMcpConnection.id, id)));
    return row;
  }

  /** Conexão pelo id, sempre dentro do tenant (callback do OAuth, que não tem agente na rota). */
  async findById(tenantId: string, id: string): Promise<McpConnectionRow | undefined> {
    if (!UUID.test(id)) return undefined;
    const [row] = await this.db
      .select()
      .from(agentMcpConnection)
      .where(and(eq(agentMcpConnection.tenantId, tenantId), eq(agentMcpConnection.id, id)));
    return row;
  }

  async insert(
    tenantId: string,
    agentId: string,
    values: NewMcpConnection,
  ): Promise<McpConnectionRow> {
    const [row] = await this.db
      .insert(agentMcpConnection)
      .values({ ...values, tenantId, agentId })
      .returning();
    return row!;
  }

  async update(
    tenantId: string,
    agentId: string,
    id: string,
    patch: McpConnectionPatch,
  ): Promise<McpConnectionRow | undefined> {
    const [row] = await this.db
      .update(agentMcpConnection)
      .set(patch)
      .where(and(this.scope(tenantId, agentId), eq(agentMcpConnection.id, id)))
      .returning();
    return row;
  }

  async delete(tenantId: string, agentId: string, id: string): Promise<void> {
    await this.db
      .delete(agentMcpConnection)
      .where(and(this.scope(tenantId, agentId), eq(agentMcpConnection.id, id)));
  }

  /** Agente removido: o GPTMaker descarta as conexões junto; aqui apaga os registros e segredos. */
  async deleteByAgent(tenantId: string, agentId: string): Promise<void> {
    await this.db.delete(agentMcpConnection).where(this.scope(tenantId, agentId));
  }
}
