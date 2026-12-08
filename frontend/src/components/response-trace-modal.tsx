'use client';

import type { ResponseTraceView, TraceToolView } from '@gptmaker/contracts';
import { Modal } from '@/components/modal';
import { Alert, Badge, Loading, type Tone } from '@/components/ui';
import { MESSAGES } from '@/i18n/config';
import { knowledgeLabelKind, prettyJson, proximityPercent } from '@/lib/agent-chats';

/** Textos da janela: o mesmo bloco `chats.trace` de `messages/*`, no idioma do portal ou em pt-BR no backoffice. */
export type TraceLabels = (typeof MESSAGES)['pt-BR']['chats']['trace'];

/** Backoffice não tem seletor de idioma: usa pt-BR. */
export const ADMIN_TRACE_LABELS: TraceLabels = MESSAGES['pt-BR'].chats.trace;

export type TraceState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; trace: ResponseTraceView };

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));

const OUTCOME_TONE: Record<TraceToolView['outcome'], Tone> = {
  ok: 'green',
  simulated: 'green',
  invalid: 'amber',
  not_found: 'amber',
  not_identified: 'amber',
  unavailable: 'red',
  rate_limited: 'red',
  timeout: 'red',
  failed: 'red',
};

/** Bloco de texto preservando quebras e com rolagem própria (retornos podem ser longos). */
function Block({ label, text }: { label: string; text: string }) {
  return (
    <div className="mt-3">
      <p className="text-xs font-medium text-zinc-500">{label}</p>
      <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-zinc-50 p-3 text-xs break-words whitespace-pre-wrap text-zinc-800">
        {text}
      </pre>
    </div>
  );
}

/**
 * Janela com o que o agente usou numa resposta (spec agent-response-trace): trechos de
 * treinamento e ações executadas, com argumentos e retorno. Compartilhada pelo portal e pelo
 * backoffice; quem abre carrega o rastro e entrega o estado.
 */
export function ResponseTraceModal({
  labels,
  state,
  onClose,
}: {
  labels: TraceLabels;
  state: TraceState;
  onClose: () => void;
}) {
  return (
    <Modal title={labels.title} onRequestClose={onClose}>
      {state.status === 'loading' && <Loading label={labels.loading} />}
      {state.status === 'error' && <Alert tone="error">{state.message}</Alert>}
      {state.status === 'ready' && <TraceBody labels={labels} trace={state.trace} />}
    </Modal>
  );
}

function TraceBody({ labels, trace }: { labels: TraceLabels; trace: ResponseTraceView }) {
  if (!trace.recorded) return <Alert tone="warning">{labels.notRecorded}</Alert>;
  if (trace.knowledge.length === 0 && trace.tools.length === 0) {
    return <p className="text-sm text-zinc-600">{labels.nothingUsed}</p>;
  }
  return (
    <div className="space-y-6">
      <section aria-label={labels.knowledgeTitle}>
        <h3 className="text-sm font-semibold text-zinc-900">{labels.knowledgeTitle}</h3>
        {trace.knowledge.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">{labels.knowledgeEmpty}</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {trace.knowledge.map((item, index) => {
              const kind = knowledgeLabelKind(item);
              return (
                <li
                  key={`${item.trainingId}-${index}`}
                  className="rounded-xl border border-zinc-200 p-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium text-zinc-900">
                      {kind === 'name'
                        ? item.trainingName
                        : kind === 'removed'
                          ? labels.removedTraining
                          : labels.unknownTraining}
                    </p>
                    <Badge tone="brand">
                      {fill(labels.proximity, { value: `${proximityPercent(item.distance)}%` })}
                    </Badge>
                  </div>
                  <p className="mt-2 text-sm whitespace-pre-wrap text-zinc-700">{item.content}</p>
                  {item.truncated && (
                    <p className="mt-2 text-xs text-zinc-500">{labels.truncated}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-label={labels.toolsTitle}>
        <h3 className="text-sm font-semibold text-zinc-900">{labels.toolsTitle}</h3>
        {trace.tools.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">{labels.toolsEmpty}</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {trace.tools.map((tool, index) => (
              <li key={index} className="rounded-xl border border-zinc-200 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-zinc-900">
                    {tool.name ?? labels.unknownTool}
                  </p>
                  <Badge tone="zinc">{labels.kinds[tool.kind]}</Badge>
                  <Badge tone={OUTCOME_TONE[tool.outcome]}>{labels.outcomes[tool.outcome]}</Badge>
                  <span className="text-xs text-zinc-500">
                    {fill(labels.duration, { ms: tool.durationMs })}
                  </span>
                </div>
                <Block label={labels.arguments} text={prettyJson(tool.args)} />
                <Block label={labels.returned} text={tool.output} />
                {tool.detail && <Block label={labels.details} text={prettyJson(tool.detail)} />}
                {tool.truncated && <p className="mt-2 text-xs text-zinc-500">{labels.truncated}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
