import type { ChatFailureReason, ChatFailureToolView, TraceRoundView } from '@gptmaker/contracts';
import { OpenRouterChatError } from '../models';
import { EngineError } from './engine.errors';
import { newRecorder, type CallRecorder } from './call-payload';
import type { ToolTrace } from './internal-extensions';

/**
 * Chamadas ao modelo e falhas de resposta (spec engine-call-trace). Tudo aqui é número e código:
 * nunca texto da conversa, argumento de ferramenta nem a mensagem de erro do provedor.
 */

/** O que o laço de `converse` acumula e `reply` grava, com a resposta ou com a falha. */
export interface CallSink {
  rounds: TraceRoundView[];
  tools: ToolTrace[];
  /** Captura da request e da response de cada chamada; nulo = gravação desligada. */
  recorder: CallRecorder | null;
}

export const newSink = (captureCalls = false): CallSink => ({
  rounds: [],
  tools: [],
  recorder: captureCalls ? newRecorder() : null,
});

/** Código do motivo a partir do erro que fez a mensagem falhar. */
export function failureReasonOf(error: unknown): ChatFailureReason {
  if (error instanceof EngineError) {
    return error.kind === 'NOT_CONFIGURED' ? 'NOT_CONFIGURED' : 'TOOL_ROUNDS_EXCEEDED';
  }
  if (error instanceof OpenRouterChatError) {
    if (error.kind === 'INVALID_RESPONSE') return 'EMPTY_RESPONSE';
    if (error.isTransient) return 'PROVIDER_UNAVAILABLE';
    return 'PROVIDER_REJECTED';
  }
  return 'UNKNOWN';
}

/** Das ferramentas que rodaram, só o que serve para entender a falha. */
export function failureTools(traces: readonly ToolTrace[]): ChatFailureToolView[] {
  return traces.map((trace) => ({
    kind: trace.kind,
    name: trace.name,
    outcome: trace.outcome,
    durationMs: trace.durationMs,
  }));
}

/** Lê as rodadas gravadas; ausente ou fora do formato vira `null` (a tela explica, não zera). */
export function parseRounds(raw: unknown): TraceRoundView[] | null {
  return Array.isArray(raw) ? (raw as TraceRoundView[]) : null;
}
