import {
  type AdminToolCallKind,
  type AdminToolCallOutcome,
  type AdminToolCallSource,
  type BusinessHours,
  WEEK_DAYS,
  type WeekDay,
} from '@gptmaker/contracts';

/** Textos e formatos da visão do agente no backoffice (spec agent-admin-view). */

export const brl = (value: number): string =>
  value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Custo por resposta é de centavos de dólar: mostra mais casas que uma moeda comum. */
export const usd = (value: number): string =>
  value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });

export const tokens = (value: number): string => value.toLocaleString('pt-BR');

export const AGENT_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Ativo',
  INACTIVE: 'Inativo',
  OUT_OF_SYNC: 'Fora de sincronia',
};

export const TRAINING_TYPE_LABELS = {
  TEXT: 'Texto',
  DOCUMENT: 'Documento',
  WEBSITE: 'Site',
  VIDEO: 'Vídeo',
} as const;

export const TRAINING_STATUS_LABELS = {
  PROCESSING: 'Processando',
  DONE: 'Pronto',
  FAILED: 'Falhou',
  EXPIRED: 'Expirado',
} as const;

export const FUNCTION_MODE_LABELS = {
  SIMPLE: 'Simples',
  ADVANCED: 'Avançado',
  TAKEN_OVER: 'Editado pelo parceiro',
} as const;

export const PUBLICATION_STATUS_LABELS = {
  IDLE: 'Publicada',
  PENDING: 'Publicando',
  FAILED: 'Falha na publicação',
} as const;

const DAY_LABELS: Record<WeekDay, string> = {
  mon: 'Seg',
  tue: 'Ter',
  wed: 'Qua',
  thu: 'Qui',
  fri: 'Sex',
  sat: 'Sáb',
  sun: 'Dom',
};

/** Uma linha por dia da semana: `Seg: 09:00–18:00`, `Sáb: fechado`. */
export function businessHoursLines(hours: BusinessHours): string[] {
  return WEEK_DAYS.map((day) => {
    const intervals = hours.days[day];
    return `${DAY_LABELS[day]}: ${
      intervals.length === 0 ? 'fechado' : intervals.map((i) => `${i.start}–${i.end}`).join(', ')
    }`;
  });
}

/** Hoje (data local do navegador) e o início do período padrão de 30 dias, em `AAAA-MM-DD`. */
export function defaultUsagePeriod(now = new Date()): { from: string; to: string } {
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const start = new Date(now);
  start.setDate(start.getDate() - 29);
  return { from: iso(start), to: iso(now) };
}

/** Chamadas de ferramenta do motor interno (spec agent-admin-view, "Chamadas de ferramenta"). */
export const TOOL_KIND_LABELS: Record<AdminToolCallKind, string> = {
  bitrix: 'Bitrix24',
  api: 'API do cliente',
  crm: 'CRM',
  mcp: 'Servidor MCP',
  internal: 'Ferramenta interna',
  unknown: 'Desconhecida',
};

export const TOOL_OUTCOME_LABELS: Record<AdminToolCallOutcome, string> = {
  ok: 'Sucesso',
  invalid: 'Argumento inválido',
  not_found: 'Não encontrada',
  not_identified: 'Cliente não identificado',
  simulated: 'Simulada (teste)',
  unavailable: 'Indisponível',
  rate_limited: 'Limite de uso',
  timeout: 'Tempo esgotado',
  failed: 'Falha',
};

export const TOOL_SOURCE_LABELS: Record<AdminToolCallSource, string> = {
  channel: 'Conversa real',
  test: 'Teste',
};

/** Cor do resultado: sucesso e simulação em verde, problema do lado do sistema em vermelho. */
export function toolOutcomeTone(outcome: AdminToolCallOutcome): 'green' | 'amber' | 'red' | 'zinc' {
  if (outcome === 'ok' || outcome === 'simulated') return 'green';
  if (outcome === 'failed' || outcome === 'timeout' || outcome === 'unavailable') return 'red';
  if (outcome === 'invalid' || outcome === 'not_found' || outcome === 'rate_limited')
    return 'amber';
  return 'zinc';
}

export interface ToolCallFilters {
  from: string;
  to: string;
  kind?: AdminToolCallKind | '';
  outcome?: AdminToolCallOutcome | '';
  source?: AdminToolCallSource | '';
}

/** Endereço da consulta: filtros vazios ficam de fora, e o cursor só entra do "carregar mais". */
export function toolCallsPath(
  tenantId: string,
  agentId: string,
  filters: ToolCallFilters,
  cursor?: string | null,
): string {
  const query = new URLSearchParams({ from: filters.from, to: filters.to });
  if (filters.kind) query.set('kind', filters.kind);
  if (filters.outcome) query.set('outcome', filters.outcome);
  if (filters.source) query.set('source', filters.source);
  if (cursor) query.set('cursor', cursor);
  return `/admin/tenants/${tenantId}/agents/${agentId}/tool-calls?${query.toString()}`;
}
