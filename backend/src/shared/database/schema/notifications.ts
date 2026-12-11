import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, timestamptz, updatedAt } from '../columns';
import { tenant } from './tenancy';

export const notificationType = pgEnum('notification_type', [
  'CREDIT_80',
  'CREDIT_ZERO',
  'PAYMENT_FAILED',
  'PERIOD_ENDING',
  'MODEL_DOWNGRADED',
  'TEST',
  'BROADCAST',
  'TRIAL_ACTIVATION',
  'INVOICE_DUE',
]);

export const broadcastAudienceMode = pgEnum('broadcast_audience_mode', ['FILTER', 'MANUAL']);

/** Textos da campanha por idioma: pt-BR obrigatório, en e es opcionais (spec backoffice-broadcast-notifications). */
export interface BroadcastMessages {
  'pt-BR': string;
  en?: string;
  es?: string;
}

/**
 * Campanha de notificação disparada pelo backoffice (design 5 e 6). A lista real de quem recebeu
 * são as linhas de `notification_log` com `broadcast_id`; `audience_filter` é só o filtro de
 * partida, para registro (o operador pode ajustar a lista antes de enviar).
 */
export const broadcast = pgTable('broadcast', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Gerada pela tela por tentativa de envio: repetir a chave devolve a campanha já criada. */
  idempotencyKey: text('idempotency_key').notNull().unique(),
  /** Interno: não é enviado ao cliente. */
  title: text('title').notNull(),
  messages: jsonb('messages').$type<BroadcastMessages>().notNull(),
  audienceMode: broadcastAudienceMode('audience_mode').notNull(),
  audienceFilter: jsonb('audience_filter').$type<Record<string, unknown>>(),
  tenantCount: integer('tenant_count').notNull(),
  /** Id do operador do backoffice. */
  createdBy: text('created_by').notNull(),
  createdAt: createdAt(),
});

export const notificationRuleType = pgEnum('notification_rule_type', [
  'TRIAL_ACTIVATION',
  'INVOICE_DUE',
]);

/**
 * Regra global de aviso automático (spec automatic-notifications): o time edita tipo, dias e texto
 * por idioma no backoffice; o worker avalia e enfileira o aviso no `notification_log`.
 */
export const notificationRule = pgTable(
  'notification_rule',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    type: notificationRuleType('type').notNull(),
    days: integer('days').notNull(),
    messages: jsonb('messages').$type<BroadcastMessages>().notNull(),
    enabled: boolean('enabled').notNull().default(true),
    /** Id do operador do backoffice. */
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('notification_rule_type_days_uq').on(t.type, t.days),
    check('notification_rule_days_range', sql`${t.days} >= 0 and ${t.days} <= 365`),
  ],
);

/** Só guarda desativações: a regra desligada para um portal. Reativar apaga a linha. */
export const notificationRuleTenantOverride = pgTable(
  'notification_rule_tenant_override',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => notificationRule.id, { onDelete: 'cascade' }),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.ruleId] })],
);

export const notificationStatus = pgEnum('notification_status', ['PENDING', 'SENT', 'FAILED']);

/** Usuários do portal escolhidos pelo administrador para receber os avisos do app (11.9). */
export const notificationRecipient = pgTable(
  'notification_recipient',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    bitrixUserId: text('bitrix_user_id').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.bitrixUserId] })],
);

/**
 * Administradores do portal vistos nas sessões do app (claim `isAdmin` do JWT). O Bitrix24 não
 * lista administradores pela API; com o usuário que instalou o app (dono do token), são o destino
 * dos avisos quando não há destinatários configurados.
 */
export const portalAdmin = pgTable(
  'portal_admin',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    bitrixUserId: text('bitrix_user_id').notNull(),
    lastSeenAt: timestamptz('last_seen_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.bitrixUserId] })],
);

/**
 * Avisos do app: um por (tenant, tipo, chave de deduplicação), que garante o "uma vez por ciclo"
 * e por evento. O próprio registro é a fila de envio: `PENDING` até ir a todos os destinatários,
 * com retentativa; `sent_to` evita reenviar a quem já recebeu.
 */
export const notificationLog = pgTable(
  'notification_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    type: notificationType('type').notNull(),
    /** Campanha de origem (só `BROADCAST`); `dedupe_key` é o id dela. */
    broadcastId: uuid('broadcast_id').references(() => broadcast.id),
    dedupeKey: text('dedupe_key').notNull(),
    message: text('message').notNull(),
    status: notificationStatus('status').notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    /** Ids do Bitrix que já receberam (`im.notify.system.add` não é idempotente). */
    sentTo: jsonb('sent_to').$type<string[]>().notNull().default([]),
    lastError: text('last_error'),
    nextAttemptAt: timestamptz('next_attempt_at').notNull().defaultNow(),
    createdAt: createdAt(),
    sentAt: timestamptz('sent_at'),
  },
  (t) => [
    uniqueIndex('notification_log_dedupe_uq').on(t.tenantId, t.type, t.dedupeKey),
    index('notification_log_pending_idx').on(t.status, t.nextAttemptAt),
    index('notification_log_tenant_idx').on(t.tenantId, t.createdAt),
    index('notification_log_broadcast_idx').on(t.broadcastId),
  ],
);
