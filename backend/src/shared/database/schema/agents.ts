import type { BusinessHours, InactivityRules } from '@gptmaker/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, encryptedText, timestamptz, updatedAt } from '../columns';
import { aiModel } from './models';
import { tenant } from './tenancy';

export const agentType = pgEnum('agent_type', ['SUPPORT', 'SALE', 'PERSONAL']);
export const communicationType = pgEnum('communication_type', ['FORMAL', 'NORMAL', 'RELAXED']);
export const agentStatus = pgEnum('agent_status', ['ACTIVE', 'INACTIVE', 'DELETED', 'OUT_OF_SYNC']);
export const agentInactiveReason = pgEnum('agent_inactive_reason', [
  'MANUAL',
  'SUBSCRIPTION_EXPIRED',
  'TENANT_SUSPENDED',
  'UNINSTALLED',
]);

/** Registro local e dono do agente no workspace GPTMaker compartilhado (design D2). */
export const agent = pgTable(
  'agent',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    /** `null` em agente de motor interno, que não tem espelho no GPTMaker (spec internal-engine). */
    gptmakerAgentId: text('gptmaker_agent_id'),
    /** Nome do agente, igual ao do GPTMaker (agentes antigos lá podem ter o prefixo `[<tenantCode>]`). */
    name: text('name').notNull(),
    avatarUrl: text('avatar_url'),
    behavior: text('behavior'),
    type: agentType('type').notNull(),
    communicationType: communicationType('communication_type').notNull(),
    jobName: text('job_name'),
    jobSite: text('job_site'),
    jobDescription: text('job_description'),
    modelId: uuid('model_id')
      .notNull()
      .references(() => aiModel.id),
    /** Demais settings enviadas ao GPTMaker (`PUT /agents/{id}/settings`). */
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    /** Horário de funcionamento; `null` = atende 24h (spec agent-business-hours). */
    businessHours: jsonb('business_hours').$type<BusinessHours>(),
    /** Aviso enviado ao cliente que escreve fora do horário; `null` = silêncio. */
    outOfHoursMessage: text('out_of_hours_message'),
    /** Fora do horário, transfere o diálogo ao operador livre; padrão ligado (spec agent-business-hours). */
    outOfHoursTransfer: boolean('out_of_hours_transfer').notNull().default(true),
    /** Degraus de inatividade do agente interno; `null` = nenhum (spec agent-inactivity). */
    inactivityRules: jsonb('inactivity_rules').$type<InactivityRules>(),
    status: agentStatus('status').notNull().default('ACTIVE'),
    inactiveReason: agentInactiveReason('inactive_reason'),
    /** Hash SHA-256 do token dos webhooks do agente (`?t=`); o token em claro nunca é guardado. */
    webhookTokenHash: text('webhook_token_hash').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    uniqueIndex('agent_gptmaker_agent_id_uq').on(t.gptmakerAgentId),
    uniqueIndex('agent_webhook_token_hash_uq').on(t.webhookTokenHash),
    // Contagem do limite de agentes não removidos por tenant.
    index('agent_tenant_idx')
      .on(t.tenantId)
      .where(sql`${t.status} <> 'DELETED'`),
    index('agent_model_idx').on(t.modelId),
  ],
);

/**
 * Criação de agente em andamento (design D2): gravada antes do `POST` no GPTMaker e removida
 * quando o registro local fica pronto ou a criação remota é desfeita. A que sobra aponta o dono
 * de um agente órfão: pelo id, quando o GPTMaker chegou a responder; senão, pelo nome.
 */
export const agentCreationAttempt = pgTable(
  'agent_creation_attempt',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    name: text('name').notNull(),
    gptmakerAgentId: text('gptmaker_agent_id'),
    createdAt: createdAt(),
  },
  (t) => [
    index('agent_creation_attempt_gptmaker_idx').on(t.gptmakerAgentId),
    index('agent_creation_attempt_created_idx').on(t.createdAt),
  ],
);

/** Chatbot Bitrix (`imbot.v2`) registrado para o agente no portal do tenant. */
export const agentBot = pgTable(
  'agent_bot',
  {
    agentId: uuid('agent_id')
      .primaryKey()
      .references(() => agent.id),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    botId: text('bot_id').notNull(),
    botCode: text('bot_code').notNull(),
    /** Hash do nome e da foto aplicados ao bot; diferente do agente ⇒ `imbot.v2.Bot.update`. */
    profileHash: text('profile_hash'),
    registeredAt: timestamptz('registered_at').notNull().defaultNow(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('agent_bot_tenant_bot_uq').on(t.tenantId, t.botId),
    uniqueIndex('agent_bot_tenant_code_uq').on(t.tenantId, t.botCode),
  ],
);

export const trainingType = pgEnum('training_type', ['TEXT', 'WEBSITE', 'VIDEO', 'DOCUMENT']);
export const trainingStatus = pgEnum('training_status', [
  'PROCESSING',
  'DONE',
  'FAILED',
  'EXPIRED',
]);

/**
 * Imagem enviada para um treinamento de texto (spec agent-training-image). Existe antes de ser
 * ligada (`training.image_id`); a que fica sem treinamento por mais de 24 h é apagada.
 */
export const trainingImage = pgTable(
  'training_image',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    /** Chave do objeto no Spaces (SeaweedFS em dev). */
    objectKey: text('object_key').notNull(),
    /**
     * Token da URL pública estável que o GPTMaker guarda (`/public/training-images/<token>`): ele
     * não copia o arquivo e a URL pré-assinada expira e rejeita `HEAD`. Aleatório e impossível de
     * adivinhar; apagar a imagem apaga o acesso.
     */
    publicToken: text('public_token')
      .notNull()
      .default(sql`replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')`),
    fileName: text('file_name').notNull(),
    mimetype: text('mimetype').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: createdAt(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    uniqueIndex('training_image_object_key_uq').on(t.objectKey),
    uniqueIndex('training_image_public_token_uq').on(t.publicToken),
    index('training_image_tenant_idx')
      .on(t.tenantId)
      .where(sql`${t.deletedAt} is null`),
    index('training_image_agent_idx').on(t.agentId),
  ],
);

export const training = pgTable(
  'training',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    gptmakerTrainingId: text('gptmaker_training_id'),
    type: trainingType('type').notNull(),
    /** Texto do treinamento `TEXT`. */
    content: text('content'),
    /** URL do site (`WEBSITE`) ou do vídeo (`VIDEO`). */
    url: text('url'),
    trainingSubPages: boolean('training_sub_pages'),
    trainingInterval: text('training_interval'),
    /** Chave do objeto no Spaces (SeaweedFS em dev) para `DOCUMENT`. */
    documentKey: text('document_key'),
    documentName: text('document_name'),
    documentMimetype: text('document_mimetype'),
    documentSizeBytes: integer('document_size_bytes'),
    /** Imagem do treinamento `TEXT` (spec agent-training-image). */
    imageId: uuid('image_id').references((): AnyPgColumn => trainingImage.id),
    status: trainingStatus('status').notNull().default('PROCESSING'),
    /** Tags livres, já normalizadas (spec training-tags). */
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Quando o job de expiração deve retirar o treinamento do GPTMaker (spec training-expiration). */
    expiresAt: timestamptz('expires_at'),
    /** Quando o job o expirou; junto com `status = EXPIRED`. */
    expiredAt: timestamptz('expired_at'),
    /** Gerado pela função do agente: só a publicação dela altera (spec agent-training). */
    managed: boolean('managed').notNull().default(false),
    /** Hash do token do `callbackUrl` de status. */
    callbackTokenHash: text('callback_token_hash'),
    error: text('error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    uniqueIndex('training_gptmaker_training_id_uq').on(t.gptmakerTrainingId),
    index('training_agent_idx')
      .on(t.agentId)
      .where(sql`${t.deletedAt} is null`),
    index('training_tenant_idx').on(t.tenantId),
    // Varredura do job de expiração. Sem o literal `EXPIRED` no predicado: valor novo de enum não
    // pode ser usado na mesma transação da migration que o cria.
    index('training_expiry_scan_idx')
      .on(t.expiresAt)
      .where(sql`${t.expiresAt} is not null and ${t.expiredAt} is null and ${t.deletedAt} is null`),
    index('training_tags_gin_idx').using('gin', t.tags),
  ],
);

export const intentionHttpMethod = pgEnum('intention_http_method', ['GET', 'POST']);
export const intentionResponseMode = pgEnum('intention_response_mode', ['API', 'INSTRUCTIONS']);
/** `WEBHOOK`: API do cliente; `BITRIX`: ações no portal executadas pelo app (design D21). */
export const intentionKind = pgEnum('intention_kind', ['WEBHOOK', 'BITRIX']);

/** Campo que o agente coleta na conversa (`jsonName` é como é citado: `{{jsonName}}`). */
export interface IntentionField {
  name: string;
  jsonName: string;
  description: string;
  type: 'STRING' | 'NUMBER' | 'BOOLEAN' | 'DATE' | 'DATE_TIME' | 'URL';
  required: boolean;
}

/**
 * Intenção do agente (spec agent-intentions, design D21): fonte da verdade da tela, espelhada no
 * GPTMaker. Valores de cabeçalho cifrados (`FieldCipher`): costumam ser chaves de API do cliente.
 */
export const agentIntention = pgTable(
  'agent_intention',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    /** `null` até a listagem do GPTMaker devolver o id (a criação não devolve). */
    gptmakerIntentionId: text('gptmaker_intention_id'),
    kind: intentionKind('kind').notNull().default('WEBHOOK'),
    name: text('name').notNull(),
    whenToUse: text('when_to_use').notNull(),
    fields: jsonb('fields').$type<IntentionField[]>().notNull().default([]),
    httpMethod: intentionHttpMethod('http_method').notNull(),
    url: text('url').notNull(),
    headers: jsonb('headers')
      .$type<Array<{ name: string; valueEncrypted: string | null }>>()
      .notNull()
      .default([]),
    params: jsonb('params').$type<Array<{ name: string; value: string }>>().notNull().default([]),
    body: text('body'),
    autoGenerateParams: boolean('auto_generate_params').notNull().default(false),
    autoGenerateBody: boolean('auto_generate_body').notNull().default(false),
    responseMode: intentionResponseMode('response_mode').notNull().default('API'),
    instructions: text('instructions'),
    active: boolean('active').notNull().default(true),
    /** Gerada pela função do agente: só a publicação dela altera (spec agent-intentions). */
    managed: boolean('managed').notNull().default(false),
    /** Ações no portal (intenção `BITRIX`), como as dos gatilhos; textos aceitam `{{fields.x}}`. */
    actions: jsonb('actions')
      .$type<Array<{ type: string; config: Record<string, unknown> }>>()
      .notNull()
      .default([]),
    /** Token que o GPTMaker manda ao endpoint do app (intenção `BITRIX`), cifrado para ser reenviado. */
    tokenEncrypted: text('token_encrypted'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    uniqueIndex('agent_intention_gptmaker_id_uq').on(t.gptmakerIntentionId),
    // O nome identifica a intenção para o agente e para achar o id no GPTMaker.
    uniqueIndex('agent_intention_agent_name_uq')
      .on(t.agentId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} is null`),
    index('agent_intention_tenant_idx').on(t.tenantId),
  ],
);

/** Estado do diálogo da Linha Aberta: atendimento humano em curso e vínculo com o chat do GPTMaker. */
export const dialogState = pgTable(
  'dialog_state',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    dialogId: text('dialog_id').notNull(),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    gptmakerChatId: text('gptmaker_chat_id'),
    humanActive: boolean('human_active').notNull().default(false),
    humanStartedAt: timestamptz('human_started_at'),
    lastMessageAt: timestamptz('last_message_at'),
    /**
     * Última resposta do agente entregue ao cliente; nulo = sem contagem de inatividade (spec
     * agent-inactivity, design D2). A mensagem do cliente zera.
     */
    lastAgentReplyAt: timestamptz('last_agent_reply_at'),
    /** Degraus de inatividade já cumpridos na contagem atual (0 = nenhum). */
    inactivityStep: smallint('inactivity_step').notNull().default(0),
    /**
     * Início da sessão atual do diálogo, marcado no `ONIMBOTV2JOINCHAT`. O motor interno só lê o
     * histórico a partir daqui (spec internal-engine, design D1); nulo = histórico inteiro.
     */
    sessionStartedAt: timestamptz('session_started_at'),
    /**
     * Nome do contato informado pelo Bitrix24 na última resposta do canal (spec agent-chats, design
     * D9). Cifrado; a retenção do histórico o apaga quando o diálogo fica sem mensagens.
     */
    contactName: encryptedText('contact_name'),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.dialogId] }),
    index('dialog_state_gptmaker_chat_idx').on(t.gptmakerChatId),
    // Varredura de inatividade: só diálogos com contagem e sem atendimento humano.
    index('dialog_state_inactivity_idx')
      .on(t.lastAgentReplyAt)
      .where(sql`${t.lastAgentReplyAt} IS NOT NULL AND ${t.humanActive} = false`),
  ],
);

export const messageDirection = pgEnum('message_direction', ['IN', 'OUT']);
export const messageStatus = pgEnum('message_status', [
  'RECEIVED',
  'RESPONDED',
  'BLOCKED_NO_CREDIT',
  'SKIPPED_HUMAN',
  'SKIPPED_INACTIVE',
  'SKIPPED_OUT_OF_HOURS',
  'FAILED',
]);

export const messageLog = pgTable(
  'message_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agent.id),
    dialogId: text('dialog_id').notNull(),
    bitrixMessageId: text('bitrix_message_id').notNull(),
    direction: messageDirection('direction').notNull(),
    status: messageStatus('status').notNull(),
    modelCode: text('model_code'),
    attempts: integer('attempts').notNull().default(0),
    error: text('error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('message_log_message_uq').on(t.tenantId, t.bitrixMessageId, t.direction),
    index('message_log_agent_idx').on(t.agentId, t.createdAt),
    index('message_log_dialog_idx').on(t.tenantId, t.dialogId, t.createdAt),
  ],
);

export const intentionExecutionStatus = pgEnum('intention_execution_status', [
  'SUCCESS',
  'FAILED',
  'REJECTED',
]);

/** Chamadas do GPTMaker a uma intenção  (histórico e erros por portal). */
export const intentionExecution = pgTable(
  'intention_execution',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    intentionId: uuid('intention_id')
      .notNull()
      .references(() => agentIntention.id),
    status: intentionExecutionStatus('status').notNull(),
    fields: jsonb('fields').$type<Record<string, string>>().notNull().default({}),
    dialogId: text('dialog_id'),
    /** Texto devolvido ao agente. */
    message: text('message').notNull(),
    results: jsonb('results')
      .$type<
        Array<{ type: string; ok: boolean; result?: Record<string, unknown>; error?: string }>
      >()
      .notNull()
      .default([]),
    durationMs: integer('duration_ms').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('intention_execution_intention_idx').on(t.intentionId, t.createdAt),
    index('intention_execution_tenant_idx').on(t.tenantId, t.createdAt),
  ],
);
