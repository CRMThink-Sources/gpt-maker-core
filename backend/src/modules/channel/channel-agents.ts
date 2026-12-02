import { Inject, Injectable } from '@nestjs/common';
import { and, eq, ne } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { agent, agentBot } from '../../shared/database/schema/index';
import type { BotOwners } from './channel-lines';

export interface ChannelAgent {
  id: string;
  name: string;
  status: 'ACTIVE' | 'INACTIVE' | 'DELETED' | 'OUT_OF_SYNC';
  /** `null` enquanto o chatbot do agente não foi registrado no portal. */
  botId: number | null;
}

/** Agentes do tenant e seus bots (`agent_bot`); sempre filtrado por `tenantId` da sessão. */
@Injectable()
export class ChannelAgents {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Agente do tenant que não foi removido; outro tenant ou inexistente ⇒ `undefined` (404). */
  async find(tenantId: string, agentId: string): Promise<ChannelAgent | undefined> {
    const [row] = await this.db
      .select({
        id: agent.id,
        name: agent.name,
        status: agent.status,
        botId: agentBot.botId,
      })
      .from(agent)
      .leftJoin(agentBot, eq(agentBot.agentId, agent.id))
      .where(and(eq(agent.tenantId, tenantId), eq(agent.id, agentId), ne(agent.status, 'DELETED')));
    return row ? { ...row, botId: row.botId ? Number(row.botId) : null } : undefined;
  }

  /** Todos os agentes ativos ou não removidos do tenant com seu bot. */
  async list(tenantId: string): Promise<ChannelAgent[]> {
    const rows = await this.db
      .select({
        id: agent.id,
        name: agent.name,
        status: agent.status,
        botId: agentBot.botId,
      })
      .from(agent)
      .leftJoin(agentBot, eq(agentBot.agentId, agent.id))
      .where(and(eq(agent.tenantId, tenantId), ne(agent.status, 'DELETED')));
    return rows.map((row) => ({ ...row, botId: row.botId ? Number(row.botId) : null }));
  }

  static owners(agents: ChannelAgent[]): BotOwners {
    const owners: BotOwners = new Map();
    for (const row of agents) {
      if (row.botId !== null)
        owners.set(String(row.botId), { agentId: row.id, agentName: row.name });
    }
    return owners;
  }
}
