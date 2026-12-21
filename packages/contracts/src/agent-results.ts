import { z } from 'zod';

/**
 * Painel de resultados do agente de motor interno (spec agent-results-panel): agregados por
 * período, sem nenhum dado pessoal (nem contato, nem texto de conversa).
 */
export const RESULTS_PERIODS = [7, 30, 90] as const;
export type ResultsPeriod = (typeof RESULTS_PERIODS)[number];
export const RESULTS_DEFAULT_DAYS = 30;

/** Motivos da transferência para atendente humano. */
export const HANDOFF_REASONS = [
  'INTENTION',
  'LIMIT',
  'INACTIVITY',
  'OUT_OF_HOURS',
  'CRM_OUTBOUND',
  'NO_CREDIT',
  'FAILURE',
] as const;
export type HandoffReasonCode = (typeof HANDOFF_REASONS)[number];
export const handoffReasonSchema = z.enum(HANDOFF_REASONS);

/** `days` chega como texto na query string e vira número; só 7, 30 ou 90. */
export const resultsQuerySchema = z.object({
  days: z.coerce
    .number()
    .pipe(z.union([z.literal(7), z.literal(30), z.literal(90)]))
    .default(RESULTS_DEFAULT_DAYS),
});
export type ResultsQuery = z.infer<typeof resultsQuerySchema>;

export interface AgentResultsView {
  days: ResultsPeriod;
  conversations: number;
  withoutHandoff: number;
  handedOff: number;
  repliedMessages: number;
  handoffsByReason: { reason: HandoffReasonCode; count: number }[];
  /** 7 linhas (0 = domingo) × 24 colunas (hora cheia, no fuso `timezone`). */
  heatmap: number[][];
  timezone: string;
  /** ISO do primeiro `handoff_event` do agente; nulo se ainda não houve. */
  trackingSince: string | null;
}
