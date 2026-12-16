import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type {
  ChatFailureReason,
  ChatFailureToolView,
  KnowledgeLookupView,
  TraceRoundView,
} from '@gptmaker/contracts';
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
    /** Transcrição de áudio e leitura de documento (spec agent-media-understanding). */
    mediaCostUsd: numeric('media_cost_usd', { precision: 20, scale: 12 }).notNull().default('0'),
    audioSeconds: numeric('audio_seconds', { precision: 12, scale: 3 }).notNull().default('0'),
    /** Tokens × preço gravado do modelo, mais o embedding da busca e a mídia, em USD. */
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

/**
 * Cada ferramenta executada pelo motor interno (spec engine-tool-call-log, design D1): só
 * metadados para o suporte saber se o agente chamou a ferramenta e como terminou. Nunca guarda
 * argumentos, retorno nem texto da conversa. `tool_name` é nulo quando o modelo chamou um nome que
 * não existe (pode repetir texto do cliente final). `message_id` é o mesmo de `engine_usage`.
 */
export const engineToolCall = pgTable(
  'engine_tool_call',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    /** `bitrix`, `api`, `crm` ou `unknown`. */
    kind: text('kind').notNull(),
    toolName: text('tool_name'),
    outcome: text('outcome').notNull(),
    durationMs: integer('duration_ms').notNull(),
    /** `channel` (conversa real) ou `test` (teste do agente). */
    source: text('source').notNull(),
    messageId: text('message_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('engine_tool_call_agent_idx').on(t.tenantId, t.agentId, t.createdAt),
    // Varredura do job de retenção.
    index('engine_tool_call_created_idx').on(t.createdAt),
  ],
);

/**
 * Rastro de cada resposta que o motor interno entrega numa conversa real (spec
 * agent-response-trace, design D1): os trechos de conhecimento enviados ao modelo e as ferramentas
 * executadas, com argumentos e retorno. `knowledge` e `tools` são JSON cifrado e truncado (D3). A
 * FK em cascata com a mensagem do assistente faz a retenção do histórico levar o rastro junto.
 * `message_id` é a mesma chave do evento de uso (`engine_usage`).
 */
export const engineResponseTrace = pgTable(
  'engine_response_trace',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    dialogKey: text('dialog_key').notNull(),
    assistantMessageId: uuid('assistant_message_id')
      .notNull()
      .references(() => conversationMessage.id, { onDelete: 'cascade' }),
    messageId: text('message_id').notNull(),
    knowledge: encryptedText('knowledge').notNull(),
    tools: encryptedText('tools').notNull(),
    /**
     * Prompt enviado ao modelo (JSON cifrado: sistema, modelo, limite de saída, histórico e nomes
     * das ferramentas; spec internal-engine). Nulo nas respostas anteriores ao recurso.
     */
    prompt: encryptedText('prompt'),
    /**
     * Resultado da busca de conhecimento (limite, menor distância e motivo de vazio). Só números e
     * o motivo, nunca texto de cliente ou de treinamento, por isso sem cifra. Nulo antes do recurso.
     */
    knowledgeLookup: jsonb('knowledge_lookup').$type<KnowledgeLookupView>(),
    /**
     * Chamadas ao modelo desta resposta (spec engine-call-trace): `finishReason`, tokens, duração e
     * etapa de cada uma. Só números e códigos, por isso sem cifra. Nulo antes do recurso.
     */
    rounds: jsonb('rounds').$type<TraceRoundView[]>(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('engine_response_trace_message_uq').on(t.assistantMessageId),
    index('engine_response_trace_dialog_idx').on(t.tenantId, t.agentId, t.dialogKey),
  ],
);

/**
 * Falha de resposta do motor interno (spec engine-call-trace): um registro por mensagem de entrada
 * (`message_id` é o `messageIdOf` do canal), atualizado a cada nova tentativa. Só códigos, números
 * e nomes de ferramenta: nada de texto da conversa, argumento, retorno nem mensagem de erro do
 * provedor, por isso sem cifra. Retenção igual à do histórico.
 */
export const engineFailureTrace = pgTable(
  'engine_failure_trace',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    dialogKey: text('dialog_key').notNull(),
    messageId: text('message_id').notNull(),
    reason: text('reason').$type<ChatFailureReason>().notNull(),
    attempts: integer('attempts').notNull().default(1),
    rounds: jsonb('rounds').$type<TraceRoundView[]>().notNull(),
    tools: jsonb('tools').$type<ChatFailureToolView[]>().notNull(),
    handedOff: boolean('handed_off').notNull().default(false),
    handedOffAt: timestamp('handed_off_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('engine_failure_trace_message_uq').on(t.tenantId, t.messageId),
    index('engine_failure_trace_dialog_idx').on(t.tenantId, t.agentId, t.dialogKey, t.createdAt),
    // Varredura do job de retenção.
    index('engine_failure_trace_created_idx').on(t.createdAt),
  ],
);

/**
 * Conteúdo de cada chamada ao modelo (spec engine-call-payload): a request e a response inteiras,
 * em JSON comprimido (gzip, base64) e cifrado. Vive pouco (`ENGINE_CALL_PAYLOAD_RETENTION_DAYS`) e é
 * ligado à resposta ou à falha pelo `message_id` da mensagem de entrada, o mesmo do rastro e da
 * falha, mais a posição da chamada. Nova tentativa da mesma mensagem sobrescreve a posição.
 */
export const engineCallPayload = pgTable(
  'engine_call_payload',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    messageId: text('message_id').notNull(),
    callIndex: integer('call_index').notNull(),
    request: encryptedText('request').notNull(),
    /** Nulo quando a chamada falhou no provedor (`error_kind` diz como). */
    response: encryptedText('response'),
    truncated: boolean('truncated').notNull().default(false),
    /** Só o tipo do erro (`OpenRouterChatError.kind`), nunca a mensagem. */
    errorKind: text('error_kind'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('engine_call_payload_call_uq').on(t.tenantId, t.messageId, t.callIndex),
    // Varredura do job de retenção.
    index('engine_call_payload_created_idx').on(t.createdAt),
  ],
);

/**
 * Análise por IA de uma resposta do agente (spec agent-response-analysis, design D7). Uma por
 * resposta e expectativa (`request_hash`): repetir o pedido devolve esta linha sem nova chamada nem
 * cobrança. Expectativa e resultado são cifrados; os tokens e o custo em dólar ficam só para o
 * backoffice. Apagada junto da mensagem do agente (cascata) e, com ela, pela retenção do histórico.
 */
export const responseAnalysis = pgTable(
  'response_analysis',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    assistantMessageId: uuid('assistant_message_id')
      .notNull()
      .references(() => conversationMessage.id, { onDelete: 'cascade' }),
    /** SHA-256 da expectativa normalizada (vazia tem o próprio hash). */
    requestHash: text('request_hash').notNull(),
    expectation: encryptedText('expectation'),
    /** JSON do resultado (`ResponseAnalysisOutput`), cifrado. */
    result: encryptedText('result').notNull(),
    model: text('model').notNull(),
    promptTokens: integer('prompt_tokens').notNull(),
    completionTokens: integer('completion_tokens').notNull(),
    reportedCostUsd: numeric('reported_cost_usd', { precision: 20, scale: 12 }),
    creditsCharged: integer('credits_charged').notNull().default(0),
    /** A resposta não tinha o prompt gravado: a análise usou só o resto do rastro. */
    partial: boolean('partial').notNull().default(false),
    /** Alguma parte da entrada passou do teto e foi cortada. */
    truncated: boolean('truncated').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('response_analysis_request_uq').on(t.tenantId, t.assistantMessageId, t.requestHash),
    index('response_analysis_message_idx').on(t.assistantMessageId),
  ],
);
