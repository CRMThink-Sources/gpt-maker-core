import { type BusinessHours, WEEK_DAYS, type WeekDay } from '@gptmaker/contracts';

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
