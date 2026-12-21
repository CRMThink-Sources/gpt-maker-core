import type { ModelCapabilities } from '@gptmaker/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, timestamptz, updatedAt } from '../columns';
import { tenant } from './tenancy';

/** Quem executa o modelo: GPTMaker (`code` = `prefferModel`) ou o motor próprio via OpenRouter. */
export const aiModelProvider = pgEnum('ai_model_provider', ['gptmaker', 'openrouter']);

/** Catálogo de modelos de IA (spec ai-model-catalog). `code` = valor de `prefferModel` no GPTMaker. */
export const aiModel = pgTable(
  'ai_model',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull(),
    displayName: text('display_name').notNull(),
    description: text('description'),
    creditsPerResponse: integer('credits_per_response').notNull(),
    active: boolean('active').notNull().default(true),
    isDefault: boolean('is_default').notNull().default(false),
    /**
     * Modelo com que um agente novo nasce (spec ai-model-catalog, "Modelo inicial de agente novo").
     * Separado do padrão, que é o fallback universal e nunca é interno; este pode ser interno.
     */
    isDefaultForNewAgents: boolean('is_default_for_new_agents').notNull().default(false),
    /** Spec openrouter-models: modelo interno (`openrouter`) usa o id do OpenRouter também em `code`. */
    provider: aiModelProvider('provider').notNull().default('gptmaker'),
    openrouterModelId: text('openrouter_model_id'),
    /** Com `true`, só os tenants de `ai_model_tenant_access` acessam o modelo (design D2). */
    restrictToTenants: boolean('restrict_to_tenants').notNull().default(false),
    /** Foto de preço do cadastro, em USD por token (numeric guarda a precisão exata). */
    pricePromptUsd: numeric('price_prompt_usd', { precision: 20, scale: 12 }),
    priceCompletionUsd: numeric('price_completion_usd', { precision: 20, scale: 12 }),
    contextLength: integer('context_length'),
    priceSnapshotAt: timestamptz('price_snapshot_at'),
    /**
     * Foto das capacidades do OpenRouter (spec openrouter-models). `null` = desconhecido: modelo do
     * GPTMaker, cadastrado antes das capacidades ou catálogo sem `supported_parameters`. Só
     * `supports_tools = false` bloqueia ou avisa (design D1); a coluna espelha o jsonb para consulta.
     */
    supportsTools: boolean('supports_tools'),
    capabilities: jsonb('capabilities').$type<ModelCapabilities>(),
    capabilitiesSnapshotAt: timestamptz('capabilities_snapshot_at'),
    deletedAt: timestamptz('deleted_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Código único entre modelos não removidos; um removido pode ser recadastrado.
    uniqueIndex('ai_model_code_uq')
      .on(t.code)
      .where(sql`${t.deletedAt} is null`),
    // No máximo um modelo padrão.
    uniqueIndex('ai_model_default_uq')
      .on(t.isDefault)
      .where(sql`${t.isDefault} and ${t.deletedAt} is null`),
    // No máximo um modelo inicial de agente novo.
    uniqueIndex('ai_model_initial_uq')
      .on(t.isDefaultForNewAgents)
      .where(sql`${t.isDefaultForNewAgents} and ${t.deletedAt} is null`),
    check('ai_model_credits_positive', sql`${t.creditsPerResponse} > 0`),
    // Modelo interno exige o id do OpenRouter e a foto de preço completa.
    check(
      'ai_model_openrouter_fields',
      sql`${t.provider} <> 'openrouter' or (
        ${t.openrouterModelId} is not null
        and ${t.pricePromptUsd} is not null
        and ${t.priceCompletionUsd} is not null
        and ${t.priceSnapshotAt} is not null
      )`,
    ),
    check(
      'ai_model_price_non_negative',
      sql`coalesce(${t.pricePromptUsd}, 0) >= 0 and coalesce(${t.priceCompletionUsd}, 0) >= 0`,
    ),
    // O mesmo modelo do OpenRouter não é cadastrado duas vezes entre os não removidos.
    uniqueIndex('ai_model_openrouter_id_uq')
      .on(t.openrouterModelId)
      .where(sql`${t.openrouterModelId} is not null and ${t.deletedAt} is null`),
  ],
);

/** Liberação de modelo interno por portal (spec openrouter-models). Vale com `restrict_to_tenants`. */
export const aiModelTenantAccess = pgTable(
  'ai_model_tenant_access',
  {
    modelId: uuid('model_id')
      .notNull()
      .references(() => aiModel.id),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenant.id),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.modelId, t.tenantId] }),
    index('ai_model_tenant_access_tenant_idx').on(t.tenantId),
  ],
);

/**
 * Parâmetros da sugestão de créditos (design D6). Linha única (`id = true`), criada na primeira
 * leitura com os valores de partida; R$ 0,0788 = R$ 197 ÷ 2.500 créditos do plano mais barato.
 */
export const aiPricingSetting = pgTable(
  'ai_pricing_setting',
  {
    id: boolean('id').primaryKey().default(true),
    creditValueBrl: numeric('credit_value_brl', { precision: 12, scale: 6 })
      .notNull()
      .default('0.0788'),
    usdBrl: numeric('usd_brl', { precision: 12, scale: 4 }).notNull().default('5.5'),
    marginPct: numeric('margin_pct', { precision: 10, scale: 2 }).notNull().default('100'),
    avgInputTokens: integer('avg_input_tokens').notNull().default(3000),
    avgOutputTokens: integer('avg_output_tokens').notNull().default(500),
    updatedBy: text('updated_by'),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('ai_pricing_setting_singleton', sql`${t.id}`),
    check(
      'ai_pricing_setting_positive',
      sql`${t.creditValueBrl} > 0 and ${t.usdBrl} > 0 and ${t.marginPct} >= 0
        and ${t.avgInputTokens} > 0 and ${t.avgOutputTokens} > 0`,
    ),
  ],
);

export const aiModelCostHistory = pgTable(
  'ai_model_cost_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    modelId: uuid('model_id')
      .notNull()
      .references(() => aiModel.id),
    previousCost: integer('previous_cost').notNull(),
    newCost: integer('new_cost').notNull(),
    changedBy: text('changed_by').notNull(),
    changedAt: timestamptz('changed_at').notNull().defaultNow(),
  },
  (t) => [index('ai_model_cost_history_model_idx').on(t.modelId, t.changedAt)],
);

export const planType = pgEnum('plan_type', ['subscription', 'one_time']);

/**
 * Direitos do GPTMaker por plano do SPA 1138. Preço e intervalo vêm do crmthink-platform;
 * plano sem registro aqui não é exibido ao tenant (spec credit-billing).
 */
export const planEntitlement = pgTable(
  'plan_entitlement',
  {
    planSpaId: text('plan_spa_id').primaryKey(),
    planType: planType('plan_type').notNull(),
    /** Créditos concedidos a cada ciclo (planos `subscription`). */
    creditsPerCycle: integer('credits_per_cycle'),
    /** Créditos do pacote (planos `one_time`, produto "Créditos GPTMaker"). */
    creditsPerPackage: integer('credits_per_package'),
    maxTrainings: integer('max_trainings'),
    maxDocumentStorageMb: integer('max_document_storage_mb'),
    active: boolean('active').notNull().default(true),
    updatedBy: text('updated_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'plan_entitlement_credits_by_type',
      sql`(${t.planType} = 'subscription' and ${t.creditsPerCycle} is not null and ${t.creditsPerCycle} >= 0)
        or (${t.planType} = 'one_time' and ${t.creditsPerPackage} is not null and ${t.creditsPerPackage} > 0)`,
    ),
  ],
);

export const planAllowedModel = pgTable(
  'plan_allowed_model',
  {
    planSpaId: text('plan_spa_id')
      .notNull()
      .references(() => planEntitlement.planSpaId, { onDelete: 'cascade' }),
    modelId: uuid('model_id')
      .notNull()
      .references(() => aiModel.id),
  },
  (t) => [primaryKey({ columns: [t.planSpaId, t.modelId] })],
);
