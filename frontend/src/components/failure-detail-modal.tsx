'use client';

import type { ChatFailureDetail } from '@gptmaker/contracts';
import { Modal } from '@/components/modal';
import { ModelRoundsTable } from '@/components/model-rounds-table';
import { ADMIN_TRACE_LABELS } from '@/components/response-trace-modal';
import { Badge } from '@/components/ui';
import { MESSAGES } from '@/i18n/config';

export type FailureLabels = (typeof MESSAGES)['pt-BR']['chats']['failure'];

/** Backoffice não tem seletor de idioma: usa pt-BR. */
export const ADMIN_FAILURE_LABELS: FailureLabels = MESSAGES['pt-BR'].chats.failure;

/**
 * Detalhe técnico de uma falha de resposta (spec engine-call-trace): só o backoffice o recebe.
 * Mostra o motivo em código, as tentativas, as chamadas ao modelo e as ferramentas que rodaram, sem
 * texto da conversa.
 */
export function FailureDetailModal({
  detail,
  handedOff,
  labels = ADMIN_FAILURE_LABELS,
  traceLabels = ADMIN_TRACE_LABELS,
  onClose,
}: {
  detail: ChatFailureDetail;
  handedOff: boolean;
  labels?: FailureLabels;
  traceLabels?: typeof ADMIN_TRACE_LABELS;
  onClose: () => void;
}) {
  return (
    <Modal title={labels.title} onRequestClose={onClose} size="wide">
      <div className="space-y-6">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-zinc-500">{labels.reason}</dt>
          <dd className="text-zinc-800">
            {labels.reasons[detail.reason]} <span className="text-zinc-500">({detail.reason})</span>
          </dd>
          <dt className="text-zinc-500">{labels.attempts}</dt>
          <dd className="text-zinc-800">{detail.attempts}</dd>
          <dt className="text-zinc-500">{labels.handedOff}</dt>
          <dd className="text-zinc-800">{handedOff ? labels.yes : labels.no}</dd>
        </dl>

        <section aria-label={traceLabels.roundsTitle}>
          <h3 className="text-sm font-semibold text-zinc-900">{traceLabels.roundsTitle}</h3>
          {detail.rounds.length === 0 ? (
            <p className="mt-2 text-sm text-zinc-500">{traceLabels.roundsMissing}</p>
          ) : (
            <ModelRoundsTable labels={traceLabels} rounds={detail.rounds} />
          )}
        </section>

        <section aria-label={labels.toolsTitle}>
          <h3 className="text-sm font-semibold text-zinc-900">{labels.toolsTitle}</h3>
          {detail.tools.length === 0 ? (
            <p className="mt-2 text-sm text-zinc-500">{labels.toolsEmpty}</p>
          ) : (
            <ul className="mt-2 space-y-1 text-sm">
              {detail.tools.map((tool, index) => (
                <li key={index} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-zinc-900">{tool.name ?? '—'}</span>
                  <Badge tone="zinc">{traceLabels.kinds[tool.kind]}</Badge>
                  <span className="text-xs text-zinc-500">
                    {traceLabels.outcomes[tool.outcome]} · {tool.durationMs} ms
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  );
}
