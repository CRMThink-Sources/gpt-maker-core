import {
  KNOWLEDGE_EMPTY_REASONS,
  type AdminToolCallKind,
  type AdminToolCallOutcome,
  type KnowledgeLookupView,
  type TraceKnowledgeView,
  type PromptSentView,
} from '@gptmaker/contracts';
import type { KnowledgeSource } from '../knowledge';
import type { ToolTrace } from './internal-extensions';

/**
 * Limites do rastro (spec agent-response-trace, design D3), em caracteres. Cada texto é cortado no
 * seu limite e o item leva `truncated`: o rastro serve para entender a resposta, não para
 * reproduzir o retorno inteiro da API do cliente.
 */
export const TRACE_LIMITS = {
  args: 2000,
  output: 2000,
  detail: 2000,
  snippet: 1000,
  /** Prompt de sistema: bem acima do comportamento da função (3000) mais o resto do prompt. */
  prompt: 16_000,
} as const;

/** Trecho de conhecimento como fica gravado (cifrado, dentro de `engine_response_trace.knowledge`). */
export interface StoredTraceKnowledge {
  trainingId: string;
  distance: number;
  /** Ausente nos rastros gravados antes da busca por palavras. */
  origin?: TraceKnowledgeView['origin'];
  content: string;
  truncated: boolean;
}

/** Ferramenta como fica gravada (cifrada, dentro de `engine_response_trace.tools`). */
export interface StoredTraceTool {
  kind: AdminToolCallKind;
  name: string | null;
  outcome: AdminToolCallOutcome;
  durationMs: number;
  args: string;
  output: string;
  detail: string | null;
  truncated: boolean;
}

/** O que o motor enviou ao modelo, antes de truncar (spec internal-engine, design D2). */
export interface PromptSent {
  system: string;
  model: string;
  maxTokens: number;
  historyMessages: number;
  /** Só os nomes das ferramentas oferecidas; as definições vêm das intenções. */
  tools: string[];
}

interface Clipped {
  text: string;
  cut: boolean;
}

function clip(text: string, max: number): Clipped {
  if (text.length <= max) return { text, cut: false };
  // Não deixa meio par substituto (emoji) no fim: um texto com surrogate solto quebra o JSON.
  let end = max;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return { text: text.slice(0, end), cut: true };
}

export function storedKnowledge(sources: readonly KnowledgeSource[]): StoredTraceKnowledge[] {
  return sources.map((source) => {
    const content = clip(source.content, TRACE_LIMITS.snippet);
    return {
      trainingId: source.trainingId,
      distance: source.distance,
      origin: source.origin,
      content: content.text,
      truncated: content.cut,
    };
  });
}

export function storedTools(traces: readonly ToolTrace[]): StoredTraceTool[] {
  return traces.map((trace) => {
    const args = clip(trace.args, TRACE_LIMITS.args);
    const output = clip(trace.output, TRACE_LIMITS.output);
    const detail = trace.detail === null ? null : clip(trace.detail, TRACE_LIMITS.detail);
    return {
      kind: trace.kind,
      name: trace.name,
      outcome: trace.outcome,
      durationMs: trace.durationMs,
      args: args.text,
      output: output.text,
      detail: detail?.text ?? null,
      truncated: args.cut || output.cut || (detail?.cut ?? false),
    };
  });
}

/** Prompt como fica gravado (cifrado, em `engine_response_trace.prompt`), truncado no limite. */
export function storedPrompt(prompt: PromptSent): PromptSentView {
  const system = clip(prompt.system, TRACE_LIMITS.prompt);
  return {
    system: system.text,
    truncated: system.cut,
    model: prompt.model,
    maxTokens: prompt.maxTokens,
    historyMessages: prompt.historyMessages,
    tools: [...prompt.tools],
  };
}

/**
 * Os JSON que a tabela guarda. Trechos e ferramentas são sempre uma lista, mesmo vazia (ausência de
 * rastro ≠ rastro vazio); o prompt só vem quando o motor o informou.
 */
export function buildTraceBlobs(
  sources: readonly KnowledgeSource[],
  tools: readonly ToolTrace[],
  prompt?: PromptSent,
): { knowledge: string; tools: string; prompt?: string } {
  return {
    knowledge: JSON.stringify(storedKnowledge(sources)),
    tools: JSON.stringify(storedTools(tools)),
    ...(prompt && { prompt: JSON.stringify(storedPrompt(prompt)) }),
  };
}

/**
 * Lê o prompt gravado. Valor ausente, ilegível ou fora do formato vira `null`: a tela explica que
 * não há prompt em vez de quebrar (design D4).
 */
export function parsePromptBlob(raw: string): PromptSentView | null {
  try {
    const value = JSON.parse(raw) as Partial<PromptSentView> | null;
    if (
      !value ||
      typeof value.system !== 'string' ||
      typeof value.truncated !== 'boolean' ||
      typeof value.model !== 'string' ||
      typeof value.maxTokens !== 'number' ||
      typeof value.historyMessages !== 'number' ||
      !Array.isArray(value.tools) ||
      !value.tools.every((name) => typeof name === 'string')
    ) {
      return null;
    }
    return value as PromptSentView;
  } catch {
    return null;
  }
}

/** Lê o que `buildTraceBlobs` gravou; um valor ilegível vira lista vazia em vez de derrubar a tela. */
export function parseTraceBlob<T>(raw: string): T[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/**
 * Lê o resultado da busca gravado em `knowledge_lookup`. Ausente (resposta anterior ao recurso) ou
 * fora do formato vira `null`: a tela só omite o motivo (design D5).
 */
export function parseLookup(raw: unknown): KnowledgeLookupView | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<KnowledgeLookupView>;
  if (typeof value.limit !== 'number') return null;
  if (value.nearest !== null && typeof value.nearest !== 'number') return null;
  if (value.empty !== null && !KNOWLEDGE_EMPTY_REASONS.some((reason) => reason === value.empty)) {
    return null;
  }
  return {
    limit: value.limit,
    nearest: value.nearest as number | null,
    empty: value.empty as KnowledgeLookupView['empty'],
  };
}
