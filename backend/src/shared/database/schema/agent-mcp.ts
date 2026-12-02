import { index, jsonb, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, encryptedText, updatedAt } from '../columns';
import { agent } from './agents';
import { tenant } from './tenancy';

export const mcpConnectionStatus = pgEnum('mcp_connection_status', ['CONNECTED', 'ERROR']);

/**
 * Conexão MCP criada pelo cliente no agente (spec agent-mcp-connections, design D2). O GPTMaker
 * não lista as conexões de um agente, então esta tabela é a fonte de verdade. Os cabeçalhos
 * (JSON `{ nome: valor }`) costumam ser chaves de API e ficam cifrados. A conexão MCP interna
 * do CRM não passa por aqui (`agent_crm_access`).
 */
export const agentMcpConnection = pgTable(
  'agent_mcp_connection',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    /** Nulo enquanto a conexão está sendo criada no GPTMaker. */
    gptmakerMcpId: text('gptmaker_mcp_id'),
    name: text('name').notNull(),
    description: text('description').notNull(),
    url: text('url').notNull(),
    urlType: text('url_type').notNull().$type<'SSE' | 'STREAMABLEHTTP'>(),
    authType: text('auth_type').notNull().$type<'NO_OAUTH' | 'HEADERS'>(),
    headersEncrypted: encryptedText('headers_encrypted'),
    /** Nomes das ferramentas que o usuário deixou desativadas (reaplicado ao recriar/sincronizar). */
    disabledTools: jsonb('disabled_tools').$type<string[]>().notNull().default([]),
    status: mcpConnectionStatus('status').notNull().default('ERROR'),
    /** Motivo resumido da última falha, sem segredos nem corpo de resposta. */
    lastError: text('last_error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('agent_mcp_connection_agent_idx').on(t.tenantId, t.agentId)],
);
