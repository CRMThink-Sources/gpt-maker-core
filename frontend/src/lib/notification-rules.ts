import {
  type CreateNotificationRuleInput,
  type NotificationRuleEffectiveState,
  type NotificationRulePreview,
  type NotificationRuleType,
  type NotificationRuleView,
  type TenantNotificationRuleView,
  type UpdateNotificationRuleInput,
  NOTIFICATION_RULE_PLACEHOLDERS,
  createNotificationRuleSchema,
  renderNotificationText,
} from '@gptmaker/contracts';
import type { AdminApi } from './admin-api';

/** Regras de aviso automático do backoffice (spec automatic-notifications). */

export const RULE_TYPE_LABELS: Record<NotificationRuleType, string> = {
  TRIAL_ACTIVATION: 'Ativar o trial',
  INVOICE_DUE: 'Vencimento da fatura',
};

/** Quando o aviso sai, em palavras, para a tela e para o operador conferir o que está criando. */
export function describeRule(type: NotificationRuleType, days: number): string {
  const unit = days === 1 ? 'dia' : 'dias';
  return type === 'TRIAL_ACTIVATION'
    ? `Instalado há ${days} ${unit} e sem trial ativado`
    : `${days} ${unit} antes do fim do período`;
}

export const RULE_STATE_LABELS: Record<NotificationRuleEffectiveState, string> = {
  ACTIVE: 'Ativa',
  DISABLED_GLOBAL: 'Desativada para todos',
  DISABLED_TENANT: 'Desativada neste portal',
};

export type RuleLocale = 'pt-BR' | 'en' | 'es';

/** Regra como o operador a preenche: os dias ficam em texto até serem aplicados. */
export interface RuleForm {
  type: NotificationRuleType;
  days: string;
  enabled: boolean;
  messages: Record<RuleLocale, string>;
}

export const EMPTY_RULE_FORM: RuleForm = {
  type: 'INVOICE_DUE',
  days: '',
  enabled: true,
  messages: { 'pt-BR': '', en: '', es: '' },
};

export function formFromRule(rule: NotificationRuleView): RuleForm {
  return {
    type: rule.type,
    days: String(rule.days),
    enabled: rule.enabled,
    messages: {
      'pt-BR': rule.messages['pt-BR'],
      en: rule.messages.en ?? '',
      es: rule.messages.es ?? '',
    },
  };
}

export type RuleFormResult =
  { ok: true; value: CreateNotificationRuleInput } | { ok: false; errors: string[] };

/** Valida com o mesmo schema do backend, para a tela recusar antes de enviar. */
export function parseRuleForm(form: RuleForm): RuleFormResult {
  const days = form.days.trim();
  if (!/^\d+$/.test(days)) return { ok: false, errors: ['Informe os dias (número inteiro).'] };
  const parsed = createNotificationRuleSchema.safeParse({
    type: form.type,
    days: Number(days),
    enabled: form.enabled,
    messages: form.messages,
  });
  if (parsed.success) return { ok: true, value: parsed.data };
  return { ok: false, errors: [...new Set(parsed.error.issues.map((issue) => issue.message))] };
}

export function toUpdateInput(value: CreateNotificationRuleInput): UpdateNotificationRuleInput {
  return { days: value.days, messages: value.messages, enabled: value.enabled };
}

/** Marcadores que o tipo aceita, no formato que o operador digita. */
export function placeholderHint(type: NotificationRuleType): string {
  return NOTIFICATION_RULE_PLACEHOLDERS[type].map((name) => `{{${name}}}`).join(', ');
}

/** Prévia do texto com valores de exemplo (o envio real usa os do portal e do período). */
export function previewText(text: string): string {
  return renderNotificationText(text, {
    dias: '3 dias',
    data: '15/12/2026',
    portal: 'acme.bitrix24.com.br',
  });
}

export const notificationRulesApi = {
  list: (api: AdminApi) => api<NotificationRuleView[]>('/admin/notification-rules'),
  preview: (api: AdminApi, type: NotificationRuleType, days: number, ruleId?: string) =>
    api<NotificationRulePreview>(
      `/admin/notification-rules/preview?${new URLSearchParams({
        type,
        days: String(days),
        ...(ruleId ? { ruleId } : {}),
      })}`,
    ),
  create: (api: AdminApi, body: CreateNotificationRuleInput) =>
    api<NotificationRuleView>('/admin/notification-rules', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  update: (api: AdminApi, id: string, body: UpdateNotificationRuleInput) =>
    api<NotificationRuleView>(`/admin/notification-rules/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  remove: (api: AdminApi, id: string) =>
    api<void>(`/admin/notification-rules/${id}`, { method: 'DELETE' }),
  forTenant: (api: AdminApi, tenantId: string) =>
    api<TenantNotificationRuleView[]>(`/admin/tenants/${tenantId}/notification-rules`),
  setForTenant: (api: AdminApi, tenantId: string, ruleId: string, enabled: boolean) =>
    api<TenantNotificationRuleView[]>(`/admin/tenants/${tenantId}/notification-rules/${ruleId}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }),
};
