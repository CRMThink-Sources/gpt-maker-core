import type { AdminToolCallKind, AdminToolCallOutcome } from '@gptmaker/contracts';
import type { KnowledgeSource } from '../knowledge';
import type { ToolTrace } from './internal-extensions';

/**
 * Limites do rastro (spec agent-response-trace, design D3), em caracteres. Cada texto é cortado no
 * seu limite e o item leva `truncated`: o rastro serve para entender a resposta, não para
 * reproduzir o retorno inteiro da API do cliente.
 */
export const TRACE_LIMITS = { args: 2000, output: 2000, detail: 2000, snippet: 1000 } as const;

/** Trecho de conhecimento como fica gravado (cifrado, dentro de `engine_response_trace.knowledge`). */
export interface StoredTraceKnowledge {
  trainingId: string;
  distance: number;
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

/** Os dois JSON que a tabela guarda; sempre uma lista, mesmo vazia (ausência de rastro ≠ rastro vazio). */
export function buildTraceBlobs(
  sources: readonly KnowledgeSource[],
  tools: readonly ToolTrace[],
): { knowledge: string; tools: string } {
  return {
    knowledge: JSON.stringify(storedKnowledge(sources)),
    tools: JSON.stringify(storedTools(tools)),
  };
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
