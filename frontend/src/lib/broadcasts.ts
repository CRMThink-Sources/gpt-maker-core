import {
  BROADCAST_MESSAGE_MAX,
  BROADCAST_TENANTS_MAX,
  type AdminTenantRow,
  type BroadcastAudienceFilter,
  type BroadcastAudiencePreview,
  type BroadcastAudienceRow,
  type BroadcastDetail,
  type BroadcastView,
  type CreateBroadcastInput,
  type Locale,
  type SubscriptionStatusView,
} from '@gptmaker/contracts';
import type { AdminApi } from './admin-api';

/** Campanhas de notificação do backoffice (spec backoffice-broadcast-notifications). */

export const LOCALE_LABELS: Record<Locale, string> = {
  'pt-BR': 'Português',
  en: 'Inglês',
  es: 'Espanhol',
};

export const SUBSCRIPTION_LABELS: Record<SubscriptionStatusView, string> = {
  trialing: 'Teste grátis',
  active: 'Plano ativo',
  past_due: 'Pagamento pendente',
  cancelled: 'Encerrada',
  trial_expired: 'Teste encerrado',
};

/** Filtro como o operador o preenche: números ficam em texto até serem aplicados. */
export interface FilterForm {
  trialNotActivated: boolean;
  /** Vazio = não filtra por tempo de instalação. */
  installedAtLeastDays: string;
  subscriptionStatus: SubscriptionStatusView[];
  zeroBalance: boolean;
  noActiveAgent: boolean;
  /** Vazio = não filtra por uso. */
  noMessagesForDays: string;
  locales: Locale[];
}

/** Ponto de partida do formulário: o caso "instalou e não ativou o trial" pede 1 dia de corte. */
export const EMPTY_FILTER_FORM: FilterForm = {
  trialNotActivated: false,
  installedAtLeastDays: '',
  subscriptionStatus: [],
  zeroBalance: false,
  noActiveAgent: false,
  noMessagesForDays: '',
  locales: [],
};

export const TRIAL_NOT_ACTIVATED_FORM: FilterForm = {
  ...EMPTY_FILTER_FORM,
  trialNotActivated: true,
  installedAtLeastDays: '1',
};

function wholeDays(value: string): number | undefined {
  const text = value.trim();
  if (!/^\d+$/.test(text)) return undefined;
  return Number(text);
}

/** Atalho de filtro (chip): liga e desliga campos do mesmo formulário que "Mais filtros" edita. */
export interface QuickFilter {
  id: 'trial' | 'pastDue' | 'zeroBalance' | 'noAgent' | 'idle';
  label: string;
  isOn: (form: FilterForm) => boolean;
  toggle: (form: FilterForm) => FilterForm;
}

const IDLE_DAYS = '30';

export const QUICK_FILTERS: QuickFilter[] = [
  {
    id: 'trial',
    label: 'Instalou e não ativou o trial',
    isOn: (form) => form.trialNotActivated,
    // O corte de 1 dia evita pegar quem acabou de ativar (o evento da plataforma pode atrasar).
    toggle: (form) =>
      form.trialNotActivated
        ? {
            ...form,
            trialNotActivated: false,
            installedAtLeastDays:
              form.installedAtLeastDays === '1' ? '' : form.installedAtLeastDays,
          }
        : {
            ...form,
            trialNotActivated: true,
            installedAtLeastDays:
              form.installedAtLeastDays.trim() === '' ? '1' : form.installedAtLeastDays,
          },
  },
  {
    id: 'pastDue',
    label: 'Pagamento pendente',
    isOn: (form) => form.subscriptionStatus.includes('past_due'),
    toggle: (form) => ({
      ...form,
      subscriptionStatus: form.subscriptionStatus.includes('past_due')
        ? form.subscriptionStatus.filter((status) => status !== 'past_due')
        : [...form.subscriptionStatus, 'past_due'],
    }),
  },
  {
    id: 'zeroBalance',
    label: 'Saldo zerado',
    isOn: (form) => form.zeroBalance,
    toggle: (form) => ({ ...form, zeroBalance: !form.zeroBalance }),
  },
  {
    id: 'noAgent',
    label: 'Sem agente ativo',
    isOn: (form) => form.noActiveAgent,
    toggle: (form) => ({ ...form, noActiveAgent: !form.noActiveAgent }),
  },
  {
    id: 'idle',
    label: `Parados há ${IDLE_DAYS} dias`,
    isOn: (form) => form.noMessagesForDays === IDLE_DAYS,
    toggle: (form) => ({
      ...form,
      noMessagesForDays: form.noMessagesForDays === IDLE_DAYS ? '' : IDLE_DAYS,
    }),
  },
];

/** Há critério avançado preenchido que nenhum atalho mostra (a tela abre "Mais filtros"). */
export function hasAdvancedCriteria(form: FilterForm): boolean {
  return (
    (form.installedAtLeastDays.trim() !== '' && form.installedAtLeastDays !== '1') ||
    form.subscriptionStatus.some((status) => status !== 'past_due') ||
    form.locales.length > 0 ||
    (form.noMessagesForDays.trim() !== '' && form.noMessagesForDays !== IDLE_DAYS)
  );
}

/** Só o que o operador marcou ou preencheu entra no filtro enviado ao servidor. */
export function toAudienceFilter(form: FilterForm): BroadcastAudienceFilter {
  const installed = wholeDays(form.installedAtLeastDays);
  const silent = wholeDays(form.noMessagesForDays);
  return {
    ...(form.trialNotActivated && { trialNotActivated: true }),
    ...(installed !== undefined && { installedAtLeastDays: installed }),
    ...(form.subscriptionStatus.length > 0 && { subscriptionStatus: form.subscriptionStatus }),
    ...(form.zeroBalance && { zeroBalance: true }),
    ...(form.noActiveAgent && { noActiveAgent: true }),
    // "sem mensagens há 0 dias" não faz sentido (o servidor exige pelo menos 1).
    ...(silent !== undefined && silent >= 1 && { noMessagesForDays: silent }),
    ...(form.locales.length > 0 && { locales: form.locales }),
  };
}

/** Filtro sem critério pegaria todos os portais ativos: a tela não deixa aplicar. */
export function isFilterEmpty(filter: BroadcastAudienceFilter): boolean {
  return Object.keys(filter).length === 0;
}

/** Critérios do filtro em frases curtas, para o histórico. */
export function describeFilter(filter: BroadcastAudienceFilter | null): string[] {
  if (!filter) return [];
  const parts: string[] = [];
  if (filter.trialNotActivated) parts.push('Trial não ativado');
  if (filter.installedAtLeastDays !== undefined) {
    const days = filter.installedAtLeastDays;
    parts.push(`Instalado há pelo menos ${days} ${days === 1 ? 'dia' : 'dias'}`);
  }
  if (filter.subscriptionStatus) {
    parts.push(
      `Assinatura: ${filter.subscriptionStatus.map((s) => SUBSCRIPTION_LABELS[s]).join(', ')}`,
    );
  }
  if (filter.zeroBalance) parts.push('Saldo zerado');
  if (filter.noActiveAgent) parts.push('Sem agente ativo');
  if (filter.noMessagesForDays !== undefined) {
    parts.push(`Sem mensagens há ${filter.noMessagesForDays} dias`);
  }
  if (filter.locales)
    parts.push(`Idioma: ${filter.locales.map((l) => LOCALE_LABELS[l]).join(', ')}`);
  return parts;
}

export interface MessagesForm {
  'pt-BR': string;
  en: string;
  es: string;
}

export const EMPTY_MESSAGES: MessagesForm = { 'pt-BR': '', en: '', es: '' };

/** Texto de um idioma preenchido (espaços não contam). */
export function hasText(value: string | undefined): boolean {
  return (value ?? '').trim().length > 0;
}

export function messagesProblem(messages: MessagesForm): string | null {
  if (!hasText(messages['pt-BR'])) return 'Escreva o texto em português.';
  for (const locale of ['pt-BR', 'en', 'es'] as const) {
    if (messages[locale].trim().length > BROADCAST_MESSAGE_MAX) {
      return `O texto em ${LOCALE_LABELS[locale].toLowerCase()} passa de ${BROADCAST_MESSAGE_MAX} caracteres.`;
    }
  }
  return null;
}

export interface LanguageSummary {
  total: number;
  byLocale: Record<Locale, number>;
  /** Portais cujo idioma não tem texto: recebem o de português. */
  withoutTranslation: number;
}

export function languageSummary(
  rows: Array<Pick<BroadcastAudienceRow, 'locale'>>,
  messages: MessagesForm,
): LanguageSummary {
  const byLocale: Record<Locale, number> = { 'pt-BR': 0, en: 0, es: 0 };
  let withoutTranslation = 0;
  for (const row of rows) {
    byLocale[row.locale] += 1;
    if (row.locale !== 'pt-BR' && !hasText(messages[row.locale])) withoutTranslation += 1;
  }
  return { total: rows.length, byLocale, withoutTranslation };
}

/** Por que o envio está bloqueado (nulo = pode revisar e enviar). */
export function sendProblem(input: {
  title: string;
  messages: MessagesForm;
  selectedCount: number;
}): string | null {
  if (input.title.trim().length === 0) return 'Informe o título (uso interno).';
  const messages = messagesProblem(input.messages);
  if (messages) return messages;
  if (input.selectedCount === 0) return 'Escolha ao menos um portal.';
  if (input.selectedCount > BROADCAST_TENANTS_MAX) {
    return `Uma campanha aceita no máximo ${BROADCAST_TENANTS_MAX} portais.`;
  }
  return null;
}

/** Linha da lista de portais (busca manual) no formato do público. */
export function toAudienceRow(row: AdminTenantRow): BroadcastAudienceRow {
  return {
    id: row.id,
    domain: row.domain,
    tenantCode: row.tenantCode,
    locale: row.locale,
    installedAt: row.installedAt,
    subscriptionStatus: row.subscription?.status ?? null,
  };
}

export function createBroadcastBody(input: {
  idempotencyKey: string;
  title: string;
  messages: MessagesForm;
  selected: BroadcastAudienceRow[];
  filter: BroadcastAudienceFilter | null;
}): CreateBroadcastInput {
  const optional = (value: string) => (hasText(value) ? value.trim() : undefined);
  return {
    idempotencyKey: input.idempotencyKey,
    title: input.title.trim(),
    messages: {
      'pt-BR': input.messages['pt-BR'].trim(),
      en: optional(input.messages.en),
      es: optional(input.messages.es),
    },
    tenantIds: input.selected.map((row) => row.id),
    audienceMode: input.filter ? 'FILTER' : 'MANUAL',
    ...(input.filter && { audienceFilter: input.filter }),
  };
}

export const broadcastsApi = {
  previewAudience: (api: AdminApi, filter: BroadcastAudienceFilter) =>
    api<BroadcastAudiencePreview>('/admin/notifications/audience/preview', {
      method: 'POST',
      body: JSON.stringify({ filter }),
    }),
  searchTenants: (api: AdminApi, query: string) =>
    api<AdminTenantRow[]>(`/admin/tenants?${new URLSearchParams({ q: query })}`),
  create: (api: AdminApi, body: CreateBroadcastInput) =>
    api<BroadcastView>('/admin/notifications/broadcasts', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  list: (api: AdminApi) => api<BroadcastView[]>('/admin/notifications/broadcasts'),
  detail: (api: AdminApi, id: string) =>
    api<BroadcastDetail>(`/admin/notifications/broadcasts/${id}`),
};
