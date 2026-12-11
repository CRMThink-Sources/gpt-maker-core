import { z } from 'zod';

/** Código do modelo no GPTMaker (valor de `prefferModel`), ex.: `GPT_5_MINI`. */
export const modelCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Z0-9_]{2,64}$/, 'use letras maiúsculas, números e _ (ex.: GPT_5_MINI)');

const creditsPerResponseSchema = z.number().int().positive();

export const createModelSchema = z.object({
  code: modelCodeSchema,
  displayName: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullish(),
  creditsPerResponse: creditsPerResponseSchema,
  active: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  /** Confirma um código fora da lista conhecida do GPTMaker (modelo novo do provedor). */
  confirmUnknownCode: z.boolean().default(false),
});
export type CreateModelInput = z.input<typeof createModelSchema>;

/** O código não muda depois de criado: os agentes e o ledger o referenciam. */
export const updateModelSchema = z
  .object({
    displayName: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000).nullable(),
    creditsPerResponse: creditsPerResponseSchema,
  })
  .partial();
export type UpdateModelInput = z.input<typeof updateModelSchema>;

export const removeModelSchema = z.object({
  /** Modelo ativo que passa a atender os agentes do modelo removido. */
  replacementModelId: z.uuid().optional(),
});
export type RemoveModelInput = z.input<typeof removeModelSchema>;

export const planAllowedModelsSchema = z.object({
  modelIds: z.array(z.uuid()).max(100),
});
export type PlanAllowedModelsInput = z.input<typeof planAllowedModelsSchema>;

// ---- Modelos internos via OpenRouter (spec openrouter-models)

export const aiModelProviderSchema = z.enum(['gptmaker', 'openrouter']);
export type AiModelProvider = z.infer<typeof aiModelProviderSchema>;

/** Id do modelo no OpenRouter, ex.: `openai/gpt-4.1-mini` ou `anthropic/claude-sonnet-4:beta`. */
export const openRouterModelIdSchema = z
  .string()
  .trim()
  .min(3)
  .max(128)
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._~-]*\/[A-Za-z0-9._:~-]+$/,
    'informe o id no formato provedor/modelo',
  );

/**
 * Cadastro de modelo interno. Preço, contexto e data da foto de preço NÃO vêm do corpo: o servidor
 * os grava a partir do catálogo do OpenRouter (design D7).
 */
export const createInternalModelSchema = z.object({
  openrouterModelId: openRouterModelIdSchema,
  displayName: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullish(),
  creditsPerResponse: creditsPerResponseSchema,
  active: z.boolean().default(true),
});
export type CreateInternalModelInput = z.input<typeof createInternalModelSchema>;

/** Confirma que o preço gravado do modelo interno passa a ser o atual do catálogo (design D7). */
export const refreshModelPriceSchema = z.object({
  creditsPerResponse: creditsPerResponseSchema.optional(),
});
export type RefreshModelPriceInput = z.input<typeof refreshModelPriceSchema>;

/** Liberação por portal: a lista é preservada quando a restrição é desligada (design D2). */
export const modelTenantAccessSchema = z.object({
  restrictToTenants: z.boolean(),
  tenantIds: z.array(z.uuid()).max(2000),
});
export type ModelTenantAccessInput = z.input<typeof modelTenantAccessSchema>;

export interface ModelTenantAccessView {
  restrictToTenants: boolean;
  tenants: Array<{ id: string; name: string }>;
}

/** Parâmetros da sugestão de créditos (design D6). */
export const pricingSettingsSchema = z.object({
  /** Valor de 1 crédito em reais. */
  creditValueBrl: z.number().positive().max(1000),
  /** Câmbio USD→BRL informado manualmente. */
  usdBrl: z.number().positive().max(1000),
  /** Margem em percentual (100 = dobra o custo). Zero é permitido. */
  marginPct: z.number().min(0).max(10_000),
  avgInputTokens: z.number().int().positive().max(10_000_000),
  avgOutputTokens: z.number().int().positive().max(10_000_000),
});
export type PricingSettingsInput = z.input<typeof pricingSettingsSchema>;

export interface PricingSettingsView extends z.infer<typeof pricingSettingsSchema> {
  /** Nome do operador da última alteração; `null` enquanto estiver nos valores de partida. */
  updatedBy: string | null;
  updatedAt: string;
}

/** Conta aberta da sugestão: a tela mostra cada termo (spec openrouter-models). */
export interface CreditSuggestion {
  credits: number;
  costUsd: number;
  costBrl: number;
  terms: {
    tokensIn: number;
    tokensOut: number;
    pricePromptUsd: number;
    priceCompletionUsd: number;
    usdBrl: number;
    marginPct: number;
    creditValueBrl: number;
  };
}

/**
 * O que o OpenRouter informa que o modelo suporta (spec openrouter-models). `null` onde aparece
 * significa desconhecido: nunca equivale a "não suporta".
 */
export interface ModelCapabilities {
  /** `tools` em `supported_parameters`: o modelo consegue chamar ferramentas (intenções). */
  supportsTools: boolean;
  reasoning: boolean;
  structuredOutputs: boolean;
  /** Lista completa de `supported_parameters`, para comparar na divergência. */
  parameters: string[];
  inputModalities: string[];
  outputModalities: string[];
}

export interface OpenRouterCatalogItem {
  id: string;
  name: string;
  contextLength: number | null;
  /** USD por token; `null` quando o OpenRouter não informou um preço válido. */
  pricePromptUsd: number | null;
  priceCompletionUsd: number | null;
  /** `false` = sem preço válido, não pode ser cadastrado. */
  available: boolean;
  /** Capacidades informadas pelo OpenRouter; `null` quando ele não as informou. */
  capabilities: ModelCapabilities | null;
  /** Já existe um modelo interno não removido para este id. */
  registered: boolean;
  suggestion: CreditSuggestion | null;
}

export interface OpenRouterCatalogView {
  items: OpenRouterCatalogItem[];
  /** Lista obtida antes, servida porque o OpenRouter não respondeu. */
  stale: boolean;
  fetchedAt: string;
}

/** Foto de preço gravada no cadastro do modelo interno. */
export interface ModelPriceSnapshot {
  pricePromptUsd: number;
  priceCompletionUsd: number;
  contextLength: number | null;
  takenAt: string;
}

/** Aviso de divergência entre o preço gravado e o atual do OpenRouter (nunca é aplicado sozinho). */
export interface ModelPriceDrift {
  currentPromptUsd: number;
  currentCompletionUsd: number;
  suggestedCredits: number;
}

/**
 * Aviso de divergência entre as capacidades gravadas e as atuais do OpenRouter (nunca é aplicado
 * sozinho). `recorded = false`: modelo cadastrado antes das capacidades, ainda sem foto.
 */
export interface ModelCapabilitiesDrift {
  current: ModelCapabilities;
  recorded: boolean;
  /** O modelo gravado suportava ferramentas e o catálogo atual diz que não. */
  lostTools: boolean;
  added: string[];
  removed: string[];
}

/** Código do erro do bloqueio por falta de ferramentas (spec agent-engine-tools). */
export const MODEL_LACKS_TOOLS = 'MODEL_LACKS_TOOLS';
