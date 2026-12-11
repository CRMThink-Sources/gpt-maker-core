import { z } from 'zod';

/**
 * Regras de aviso automático (spec automatic-notifications): o time cadastra no backoffice o tipo,
 * os dias e o texto por idioma; o worker avalia as regras e envia aos portais elegíveis.
 */

export const NOTIFICATION_RULE_TYPES = ['TRIAL_ACTIVATION', 'INVOICE_DUE'] as const;
export type NotificationRuleType = (typeof NOTIFICATION_RULE_TYPES)[number];

export const NOTIFICATION_RULE_MESSAGE_MAX = 1000;
export const NOTIFICATION_RULE_DAYS_MAX = 365;

/** Marcadores aceitos por tipo (`{{dias}}` sai com a unidade: "3 dias", "1 dia"). A ativação do trial não tem data de vencimento. */
export const NOTIFICATION_RULE_PLACEHOLDERS: Record<NotificationRuleType, readonly string[]> = {
  TRIAL_ACTIVATION: ['portal'],
  INVOICE_DUE: ['dias', 'data', 'portal'],
};

const PLACEHOLDER_PATTERN = /\{\{\s*([^{}\s]*)\s*\}\}/g;

/** Marcadores `{{nome}}` presentes no texto, sem repetição. */
export function extractPlaceholders(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER_PATTERN)].map((m) => m[1] ?? ''))];
}

/** Marcadores do texto que o tipo não aceita. */
export function invalidPlaceholders(type: NotificationRuleType, text: string): string[] {
  const allowed = NOTIFICATION_RULE_PLACEHOLDERS[type];
  return extractPlaceholders(text).filter((name) => !allowed.includes(name));
}

/** Substitui os marcadores; o que não tem valor fica vazio. Usado no envio e na prévia da tela. */
export function renderNotificationText(template: string, values: Record<string, string>): string {
  return template.replace(PLACEHOLDER_PATTERN, (_match, name: string) => values[name] ?? '');
}

const optionalMessage = z
  .string()
  .trim()
  .max(NOTIFICATION_RULE_MESSAGE_MAX, `Use no máximo ${NOTIFICATION_RULE_MESSAGE_MAX} caracteres`)
  .transform((value) => value || undefined)
  .optional();

export const notificationRuleMessagesSchema = z.object({
  'pt-BR': z
    .string()
    .trim()
    .min(1, 'O texto em português é obrigatório')
    .max(
      NOTIFICATION_RULE_MESSAGE_MAX,
      `Use no máximo ${NOTIFICATION_RULE_MESSAGE_MAX} caracteres`,
    ),
  en: optionalMessage,
  es: optionalMessage,
});
export type NotificationRuleMessages = z.infer<typeof notificationRuleMessagesSchema>;

const ruleFields = {
  type: z.enum(NOTIFICATION_RULE_TYPES),
  days: z.number().int().min(0).max(NOTIFICATION_RULE_DAYS_MAX),
  messages: notificationRuleMessagesSchema,
  enabled: z.boolean().default(true),
};

/** Marcadores que o tipo não aceita, por idioma. Na edição o tipo vem da regra salva. */
export function placeholderIssues(
  type: NotificationRuleType,
  messages: NotificationRuleMessages,
): Array<{ locale: 'pt-BR' | 'en' | 'es'; name: string }> {
  const issues: Array<{ locale: 'pt-BR' | 'en' | 'es'; name: string }> = [];
  for (const locale of ['pt-BR', 'en', 'es'] as const) {
    const text = messages[locale];
    if (!text) continue;
    for (const name of invalidPlaceholders(type, text)) issues.push({ locale, name });
  }
  return issues;
}

/** Vencimento com 0 dias não alcançaria ninguém (a janela é "até N dias antes do fim"). */
export const INVOICE_DUE_MIN_DAYS = 1;

export const createNotificationRuleSchema = z.object(ruleFields).superRefine((value, ctx) => {
  if (value.type === 'INVOICE_DUE' && value.days < INVOICE_DUE_MIN_DAYS) {
    ctx.addIssue({
      code: 'custom',
      path: ['days'],
      message: 'O vencimento precisa de pelo menos 1 dia de antecedência',
    });
  }
  for (const { locale, name } of placeholderIssues(value.type, value.messages)) {
    ctx.addIssue({
      code: 'custom',
      path: ['messages', locale],
      message: `Marcador desconhecido: {{${name}}}`,
    });
  }
});
export type CreateNotificationRuleInput = z.infer<typeof createNotificationRuleSchema>;

/** O tipo não muda depois de criada; dias, textos e estado sim. */
export const updateNotificationRuleSchema = z.object({
  days: ruleFields.days,
  messages: ruleFields.messages,
  enabled: z.boolean(),
});
export type UpdateNotificationRuleInput = z.infer<typeof updateNotificationRuleSchema>;

export const setTenantRuleSchema = z.object({ enabled: z.boolean() });
export type SetTenantRuleInput = z.infer<typeof setTenantRuleSchema>;

export interface NotificationRuleView {
  id: string;
  type: NotificationRuleType;
  days: number;
  messages: { 'pt-BR': string; en?: string; es?: string };
  enabled: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** Quantos portais a regra alcançaria agora, mostrado ao salvar. */
export interface NotificationRulePreview {
  eligibleTenants: number;
}

export type NotificationRuleEffectiveState = 'ACTIVE' | 'DISABLED_GLOBAL' | 'DISABLED_TENANT';

export interface TenantNotificationRuleView {
  rule: NotificationRuleView;
  state: NotificationRuleEffectiveState;
}
