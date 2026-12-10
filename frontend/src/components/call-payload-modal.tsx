'use client';

import type { CallPayloadView } from '@gptmaker/contracts';
import { useEffect, useState } from 'react';
import { Modal } from '@/components/modal';
import type { TraceLabels } from '@/components/response-trace-modal';
import { Alert, Loading, buttonClass } from '@/components/ui';

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));

const pretty = (value: unknown): string => JSON.stringify(value, null, 2) ?? '';

type State =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; payload: CallPayloadView };

/**
 * Request e response de uma chamada ao modelo (spec engine-call-payload). Só o backoffice abre:
 * quem chama passa o carregador, que lê pela rota auditada. Empilha sobre a janela do rastro.
 */
export function CallPayloadModal({
  labels,
  callIndex,
  load,
  onClose,
}: {
  labels: TraceLabels;
  callIndex: number;
  load: (callIndex: number) => Promise<CallPayloadView>;
  onClose: () => void;
}) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [tab, setTab] = useState<'request' | 'response'>('request');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    load(callIndex)
      .then((payload) => {
        if (!cancelled) setState({ status: 'ready', payload });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [load, callIndex]);

  const payload = state.status === 'ready' ? state.payload : null;
  const text =
    payload && !payload.expired
      ? pretty(tab === 'request' ? payload.request : payload.response)
      : '';

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <Modal
      title={fill(labels.callTitle, { n: callIndex + 1 })}
      titleId="call-payload-title"
      size="wide"
      onRequestClose={onClose}
    >
      {state.status === 'loading' && <Loading label={labels.callLoading} />}
      {state.status === 'error' && <Alert tone="error">{labels.callFailed}</Alert>}
      {payload?.expired && <Alert tone="warning">{labels.callExpired}</Alert>}
      {payload && !payload.expired && (
        <div className="space-y-3">
          {payload.truncated && <Alert tone="warning">{labels.callTruncated}</Alert>}
          {payload.errorKind && (
            <Alert tone="error">{fill(labels.callError, { kind: payload.errorKind })}</Alert>
          )}
          <div className="flex items-center justify-between gap-2">
            <div role="tablist" className="flex gap-1">
              {(['request', 'response'] as const).map((name) => (
                <button
                  key={name}
                  type="button"
                  role="tab"
                  aria-selected={tab === name}
                  onClick={() => setTab(name)}
                  className={buttonClass(tab === name ? 'primary' : 'secondary', 'sm')}
                >
                  {name === 'request' ? labels.callRequest : labels.callResponse}
                </button>
              ))}
            </div>
            {text && (
              <button
                type="button"
                onClick={() => void copy()}
                aria-label={`${labels.copy}: ${tab === 'request' ? labels.callRequest : labels.callResponse}`}
                className={buttonClass('ghost', 'sm')}
              >
                {copied ? labels.copied : labels.copy}
              </button>
            )}
          </div>
          {tab === 'response' && payload.response === null ? (
            <p className="text-sm text-zinc-600">{labels.callNoResponse}</p>
          ) : (
            <pre
              role="tabpanel"
              className="max-h-[60vh] overflow-auto rounded-lg bg-zinc-50 p-3 text-xs break-words whitespace-pre-wrap text-zinc-800"
            >
              {text}
            </pre>
          )}
        </div>
      )}
    </Modal>
  );
}
