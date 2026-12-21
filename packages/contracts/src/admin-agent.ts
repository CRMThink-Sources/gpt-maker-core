import { z } from 'zod';
import type { AgentView, EngineKind } from './agents';
import type { BusinessHours } from './business-hours';

/**
 * Visão do agente no backoffice (spec agent-admin-view): ficha e conteúdo treinado (somente
 * leitura, auditados) e uso/custo/margem por período.
 */

/** Treinamento sem o texto integral: só o suficiente para saber o que o agente aprendeu. */
export interface AdminAgentTraining {
  id: string;
  type: 'TEXT' | 'WEBSITE' | 'VIDEO' | 'DOCUMENT';
  status: 'PROCESSING' | 'DONE' | 'FAILED' | 'EXPIRED';
  /** Nome do documento ou domínio do site/vídeo; `null` no texto digitado. */
  source: string | null;
  tags: string[];
  expiresAt: string | null;
  /** Gerado pela função do agente. */
  managed: boolean;
  createdAt: string;
}

export interface AdminAgentIntention {
  id: string;
  name: string;
  kind: 'WEBHOOK' | 'BITRIX';
  whenToUse: string;
  active: boolean;
  managed: boolean;
}

export interface AdminAgentFunction {
  templateCode: string;
  templateName: string;
  /** Número da versão publicada no agente; `null` antes da primeira publicação. */
  version: number | null;
  mode: 'SIMPLE' | 'ADVANCED' | 'TAKEN_OVER';
  publicationStatus: 'IDLE' | 'PENDING' | 'FAILED';
}

export interface AdminAgentView {
  id: string;
  tenantId: string;
  name: string;
  type: AgentView['type'];
  communicationType: string;
  engine: EngineKind;
  /** `null` em agente de motor interno, que não tem espelho no GPTMaker. */
  gptmakerAgentId: string | null;
  model: string | null;
  /** Mesmo aviso do portal: modelo sem ferramentas e intenção ativa (spec agent-engine-tools). */
  toolsWarning: AgentView['toolsWarning'];
  status: AgentView['status'] | 'DELETED';
  inactiveReason: string | null;
  behavior: string | null;
  jobName: string | null;
  jobSite: string | null;
  jobDescription: string | null;
  businessHours: BusinessHours | null;
  outOfHoursMessage: string | null;
  outOfHoursTransfer: boolean;
  settings: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  trainings: AdminAgentTraining[];
  intentions: AdminAgentIntention[];
  functions: AdminAgentFunction[];
}

/** Janela máxima da consulta de uso (dias), para a consulta não varrer a tabela inteira. */
export const AGENT_USAGE_MAX_DAYS = 92;

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a data no formato AAAA-MM-DD');

/** Período (inclusive) em dias do horário de Brasília; sem informar, valem os últimos 30 dias. */
export const adminAgentUsageQuerySchema = z
  .object({ from: dateOnly.optional(), to: dateOnly.optional() })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: 'A data inicial não pode ser depois da final',
    path: ['from'],
  })
  .refine(
    (q) =>
      !q.from ||
      !q.to ||
      (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < AGENT_USAGE_MAX_DAYS,
    { message: `O período máximo é de ${AGENT_USAGE_MAX_DAYS} dias`, path: ['to'] },
  );
export type AdminAgentUsageQuery = z.infer<typeof adminAgentUsageQuerySchema>;

/** Respostas de conversa real, com custo medido e valor dos créditos debitados. */
export interface AdminAgentUsageTotals {
  responses: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  costBrl: number;
  credits: number;
  creditsValueBrl: number;
  /** Valor dos créditos debitados menos o custo estimado (estimativa: usa câmbio e crédito vigentes). */
  marginBrl: number;
}

export interface AdminAgentUsageDay extends AdminAgentUsageTotals {
  /** `AAAA-MM-DD`, no horário de Brasília. */
  date: string;
}

/**
 * Análises por IA de respostas do agente (spec agent-admin-view): custo informado pelo provedor,
 * créditos debitados no razão e margem própria, fora de `totals` das respostas.
 */
export interface AdminAgentAnalysisTotals {
  analyses: number;
  /** Sem o prompt gravado. */
  partial: number;
  /** Com a entrada cortada no teto. */
  truncated: number;
  /** Sem custo informado pelo provedor: ficam fora da soma do custo. */
  withoutCost: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  costBrl: number;
  /** Créditos debitados no razão (`ref_type = 'response_analysis'`). */
  credits: number;
  creditsValueBrl: number;
  marginBrl: number;
  /** Custo em reais por análise com custo informado; nulo quando nenhuma tem. */
  avgCostBrl: number | null;
}

export interface AdminAgentAnalysisDay extends AdminAgentAnalysisTotals {
  /** `AAAA-MM-DD`, no horário de Brasília. */
  date: string;
}

export interface AdminAgentAnalysisUsage {
  days: AdminAgentAnalysisDay[];
  totals: AdminAgentAnalysisTotals;
}

export interface AdminAgentUsage {
  /** `false` quando o motor do agente não mede uso (GPTMaker): a tela avisa em vez de mostrar zeros. */
  measured: boolean;
  from: string;
  to: string;
  usdBrl: number;
  creditValueBrl: number;
  days: AdminAgentUsageDay[];
  totals: AdminAgentUsageTotals;
  /** Respostas do teste do agente: custo real, mas fora da margem. */
  test: Pick<
    AdminAgentUsageTotals,
    'responses' | 'promptTokens' | 'completionTokens' | 'costUsd' | 'costBrl'
  >;
  /** Análises de resposta por IA: custo e margem próprios; zerado quando o motor não mede. */
  analyses: AdminAgentAnalysisUsage;
}

/** Origens e resultados das ferramentas do motor interno (spec engine-tool-call-log). */
export const TOOL_CALL_KINDS = ['bitrix', 'api', 'crm', 'mcp', 'internal', 'unknown'] as const;
export type AdminToolCallKind = (typeof TOOL_CALL_KINDS)[number];
export const TOOL_CALL_OUTCOMES = [
  'ok',
  'invalid',
  'not_found',
  'not_identified',
  'simulated',
  'unavailable',
  'rate_limited',
  'timeout',
  'failed',
] as const;
export type AdminToolCallOutcome = (typeof TOOL_CALL_OUTCOMES)[number];
export const TOOL_CALL_SOURCES = ['channel', 'test'] as const;
export type AdminToolCallSource = (typeof TOOL_CALL_SOURCES)[number];

export const TOOL_CALLS_DEFAULT_LIMIT = 50;
export const TOOL_CALLS_MAX_LIMIT = 200;

/**
 * Consulta das chamadas de ferramenta (spec agent-admin-view): mesmo período do uso (dias de
 * Brasília, máximo igual), filtros opcionais e paginação por cursor opaco.
 */
export const adminAgentToolCallsQuerySchema = z
  .object({
    from: dateOnly.optional(),
    to: dateOnly.optional(),
    kind: z.enum(TOOL_CALL_KINDS).optional(),
    outcome: z.enum(TOOL_CALL_OUTCOMES).optional(),
    source: z.enum(TOOL_CALL_SOURCES).optional(),
    cursor: z.string().min(1).max(300).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(TOOL_CALLS_MAX_LIMIT)
      .default(TOOL_CALLS_DEFAULT_LIMIT),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: 'A data inicial não pode ser depois da final',
    path: ['from'],
  })
  .refine(
    (q) =>
      !q.from ||
      !q.to ||
      (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < AGENT_USAGE_MAX_DAYS,
    { message: `O período máximo é de ${AGENT_USAGE_MAX_DAYS} dias`, path: ['to'] },
  );
export type AdminAgentToolCallsQuery = z.infer<typeof adminAgentToolCallsQuerySchema>;

/** Só metadados: nunca argumentos, retorno nem texto da conversa. */
export interface AdminAgentToolCall {
  id: string;
  createdAt: string;
  kind: AdminToolCallKind;
  /** Nulo quando o modelo chamou uma ferramenta que não existe. */
  toolName: string | null;
  outcome: AdminToolCallOutcome;
  durationMs: number;
  source: AdminToolCallSource;
  /** Mesma chave da linha de uso (`engine_usage`) da resposta. */
  messageId: string;
}

export interface AdminAgentToolCallSummary {
  kind: AdminToolCallKind;
  outcome: AdminToolCallOutcome;
  count: number;
  avgMs: number;
}

export interface AdminAgentToolCalls {
  /** `false` quando o motor do agente não registra ferramentas (GPTMaker). */
  measured: boolean;
  /** Dias que os registros são guardados: período mais antigo aparece vazio, não é "sem chamadas". */
  retentionDays: number;
  from: string;
  to: string;
  summary: AdminAgentToolCallSummary[];
  items: AdminAgentToolCall[];
  nextCursor: string | null;
}
