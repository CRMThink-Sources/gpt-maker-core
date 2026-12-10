import {
  boolean,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, encryptedText, timestamptz, updatedAt } from '../columns';
import { agent } from './agents';
import { tenant } from './tenancy';

/**
 * `PENDING_AUTH` aguarda o usuário autorizar no provedor e `REAUTH_REQUIRED` perdeu a autorização
 * (spec engine-mcp-oauth); só existem em conexão `OAUTH` de agente de motor interno.
 */
export const mcpConnectionStatus = pgEnum('mcp_connection_status', [
  'CONNECTED',
  'ERROR',
  'PENDING_AUTH',
  'REAUTH_REQUIRED',
]);

/** Ferramenta do servidor MCP como foi lida na última sincronização (design D2 e D13). */
export interface McpToolSnapshot {
  name: string;
  description: string | null;
  inputSchema: Record<string, unknown>;
  /** Deixada inativa por limite (esquema de entrada grande demais). */
  notice?: 'schema_too_large' | null;
}

/**
 * Conexão MCP criada pelo cliente no agente (spec agent-mcp-connections, design D2). O GPTMaker
 * não lista as conexões de um agente, então esta tabela é a fonte de verdade. No agente de motor
 * interno (`mcp-no-motor-interno`) a conexão é local (`gptmaker_mcp_id` nulo) e as ferramentas
 * ficam em `tools_snapshot`, para montar a oferta ao modelo sem ir à rede. Os cabeçalhos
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
    authType: text('auth_type').notNull().$type<'NO_OAUTH' | 'HEADERS' | 'OAUTH'>(),
    headersEncrypted: encryptedText('headers_encrypted'),
    /** Nomes das ferramentas que o usuário deixou desativadas (reaplicado ao recriar/sincronizar). */
    disabledTools: jsonb('disabled_tools').$type<string[]>().notNull().default([]),
    /** Só no motor interno: ferramentas lidas do servidor na última sincronização. */
    toolsSnapshot: jsonb('tools_snapshot').$type<McpToolSnapshot[]>().notNull().default([]),
    /** O servidor expôs mais ferramentas do que o limite e as excedentes foram descartadas. */
    toolsTruncated: boolean('tools_truncated').notNull().default(false),
    status: mcpConnectionStatus('status').notNull().default('ERROR'),
    /** Motivo resumido da última falha, sem segredos nem corpo de resposta. */
    lastError: text('last_error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('agent_mcp_connection_agent_idx').on(t.tenantId, t.agentId)],
);

/**
 * Estado do OAuth de uma conexão local (spec engine-mcp-oauth, design D7). Separado da linha
 * principal para que os segredos não saiam nas listagens nem na montagem das ferramentas. Tudo que
 * é segredo fica cifrado; o `state` só existe aqui como hash (SHA-256), então o valor em claro
 * nunca é lido de volta. O callback não tem sessão e acha o fluxo pelo hash: tenant, agente e
 * conexão vêm sempre desta linha.
 */
export const agentMcpOauth = pgTable(
  'agent_mcp_oauth',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Apagar a conexão (ou o agente, que apaga as conexões) apaga os tokens. */
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => agentMcpConnection.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    /** Cliente registrado no provedor (JSON do SDK). */
    clientInfoEncrypted: encryptedText('client_info_encrypted'),
    /** Tokens de acesso e de renovação (JSON do SDK). */
    tokensEncrypted: encryptedText('tokens_encrypted'),
    /** Verificador PKCE da autorização em curso; apagado ao consumir o `state`. */
    codeVerifierEncrypted: encryptedText('code_verifier_encrypted'),
    stateHash: text('state_hash'),
    stateExpiresAt: timestamptz('state_expires_at'),
    /** `true` depois que o retorno do provedor usou o `state` (uso único). */
    consumed: boolean('consumed').notNull().default(false),
    /** Origem do portal que iniciou a autorização: único destino do `postMessage` da página de retorno. */
    openerOrigin: text('opener_origin'),
    accessExpiresAt: timestamptz('access_expires_at'),
    revocationEndpoint: text('revocation_endpoint'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('agent_mcp_oauth_connection_uq').on(t.connectionId),
    uniqueIndex('agent_mcp_oauth_state_hash_uq').on(t.stateHash),
  ],
);
