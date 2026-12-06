import {
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, encryptedText } from '../columns';
import { agent } from './agents';
import { aiModel } from './models';
import { tenant } from './tenancy';

export const engineMessageRole = pgEnum('engine_message_role', ['USER', 'ASSISTANT', 'TOOL']);

/**
 * Histórico das conversas respondidas pelo motor interno (spec internal-engine, design D9).
 * Conteúdo cifrado em repouso (`FieldCipher`) e apagado pelo job de retenção; sempre lido com
 * `tenant_id`. `dialog_key` é a mesma chave `tenantId:dialogId` usada no canal.
 */
export const conversationMessage = pgTable(
  'conversation_message',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    dialogKey: text('dialog_key').notNull(),
    role: engineMessageRole('role').notNull(),
    content: encryptedText('content').notNull(),
    /** Chamadas de ferramenta (JSON cifrado); só a change de ferramentas passa a preencher. */
    toolCalls: encryptedText('tool_calls'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    createdAt: createdAt(),
  },
  (t) => [
    index('conversation_message_dialog_idx').on(t.tenantId, t.agentId, t.dialogKey, t.createdAt),
    // Varredura do job de retenção.
    index('conversation_message_created_idx').on(t.createdAt),
  ],
);

/**
 * Uso medido de cada resposta do motor interno (spec internal-engine, design D10): serve à
 * análise de custo e margem. Não altera o débito (custo fixo por resposta). Uma linha por
 * mensagem (`message_id` = chave idempotente do evento de uso).
 */
export const engineUsage = pgTable(
  'engine_usage',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    modelId: uuid('model_id')
      .notNull()
      .references(() => aiModel.id),
    messageId: text('message_id').notNull(),
    /** `channel` (conversa real) ou `test` (teste do agente). */
    source: text('source').notNull().default('channel'),
    promptTokens: integer('prompt_tokens').notNull(),
    completionTokens: integer('completion_tokens').notNull(),
    /** Embedding da pergunta na busca de conhecimento (spec agent-knowledge-base); 0 sem busca. */
    embeddingTokens: integer('embedding_tokens').notNull().default(0),
    embeddingCostUsd: numeric('embedding_cost_usd', { precision: 20, scale: 12 })
      .notNull()
      .default('0'),
    /** Tokens × preço gravado do modelo mais o embedding da busca, em USD. */
    estimatedCostUsd: numeric('estimated_cost_usd', { precision: 20, scale: 12 }).notNull(),
    /** Custo informado pelo OpenRouter, quando vier. */
    reportedCostUsd: numeric('reported_cost_usd', { precision: 20, scale: 12 }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('engine_usage_message_uq').on(t.messageId),
    index('engine_usage_tenant_day_idx').on(t.tenantId, t.createdAt),
    index('engine_usage_agent_idx').on(t.agentId),
  ],
);
