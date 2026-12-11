'use client';

import type {
  ResponseAnalysisResult,
  ResponseAnalysisState,
  ResponseAnalysisView,
} from '@gptmaker/contracts';
import { RESPONSE_ANALYSIS_EXPECTATION_MAX } from '@gptmaker/contracts';
import { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Loading, Spinner, buttonClass, type Tone } from '@/components/ui';
import { MESSAGES } from '@/i18n/config';

/** Textos do painel: o bloco `chats.analysis` de `messages/*`, no idioma do portal. */
export type AnalysisLabels = (typeof MESSAGES)['pt-BR']['chats']['analysis'];

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));

const VERDICT_TONE: Record<ResponseAnalysisView['verdict'], Tone> = {
  OK: 'green',
  PROBLEM: 'amber',
  INCONCLUSIVE: 'zinc',
};

/** Um diagnóstico: veredito, resumo e um cartão por achado, sempre como sugestão (sem aplicar). */
function AnalysisCard({
  labels,
  analysis,
}: {
  labels: AnalysisLabels;
  analysis: ResponseAnalysisView;
}) {
  return (
    <article className="rounded-xl border border-zinc-200 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={VERDICT_TONE[analysis.verdict]}>{labels.verdicts[analysis.verdict]}</Badge>
        {analysis.creditsCharged > 0 && (
          <span className="text-xs text-zinc-500">
            {fill(labels.charged, { credits: analysis.creditsCharged })}
          </span>
        )}
      </div>
      {analysis.expectation && (
        <p className="mt-2 text-xs text-zinc-500">
          {fill(labels.expected, { text: analysis.expectation })}
        </p>
      )}
      <p className="mt-3 text-sm whitespace-pre-wrap text-zinc-800">{analysis.summary}</p>
      {analysis.findings.length === 0 ? (
        <p className="mt-3 text-sm text-zinc-500">{labels.noFindings}</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {analysis.findings.map((finding, index) => (
            <li key={index} className="rounded-lg bg-zinc-50 p-3">
              <p className="text-sm font-medium text-zinc-900">
                {labels.categories[finding.category]}
              </p>
              <p className="mt-2 text-xs font-medium text-zinc-500">{labels.evidence}</p>
              <p className="text-sm whitespace-pre-wrap text-zinc-700">{finding.evidence}</p>
              <p className="mt-2 text-xs font-medium text-zinc-500">{labels.suggestion}</p>
              <p className="text-sm whitespace-pre-wrap text-zinc-900">{finding.suggestion}</p>
            </li>
          ))}
        </ul>
      )}
      {(analysis.partial || analysis.truncated) && (
        <div className="mt-3 space-y-1 text-xs text-zinc-500">
          {analysis.partial && <p>{labels.partial}</p>}
          {analysis.truncated && <p>{labels.truncated}</p>}
        </div>
      )}
    </article>
  );
}

/**
 * Análise por IA de uma resposta (spec agent-response-analysis), dentro da janela do rastro do
 * portal: pede a expectativa, mostra o custo antes de analisar e lista os diagnósticos já feitos.
 * Só sugere; sem botão de aplicar. Sem `available`, nada é desenhado.
 */
export function ResponseAnalysisPanel({
  labels,
  load,
  run,
  errorMessage,
}: {
  labels: AnalysisLabels;
  load: () => Promise<ResponseAnalysisState>;
  run: (expectation: string) => Promise<ResponseAnalysisResult>;
  errorMessage: (error: unknown) => string;
}) {
  const [state, setState] = useState<ResponseAnalysisState | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [expectation, setExpectation] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reused, setReused] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Resposta em tela: o resultado de uma análise que terminou depois da troca é descartado.
  const current = useRef(load);

  useEffect(() => {
    current.current = load;
    let cancelled = false;
    load()
      .then((loaded) => {
        if (!cancelled) setState(loaded);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [load, attempt]);

  async function submit() {
    const started = current.current;
    setRunning(true);
    setError(null);
    setReused(false);
    try {
      const result = await run(expectation);
      if (current.current !== started) return;
      setReused(result.reused);
      setState((current) =>
        current
          ? {
              ...current,
              items: [
                result.analysis,
                ...current.items.filter((item) => item.id !== result.analysis.id),
              ],
            }
          : current,
      );
    } catch (e) {
      // A expectativa digitada fica na tela para tentar de novo.
      if (current.current === started) setError(errorMessage(e));
    } finally {
      setRunning(false);
    }
  }

  if (loadError) {
    return (
      <Alert tone="warning">
        <p>{labels.loadFailed}</p>
        <button
          type="button"
          onClick={() => {
            setLoadError(false);
            setAttempt((n) => n + 1);
          }}
          className={`${buttonClass('ghost', 'sm')} mt-2`}
        >
          {labels.retry}
        </button>
      </Alert>
    );
  }
  if (!state) return <Loading label={labels.loading} />;
  if (!state.available) return null;

  return (
    <section
      aria-label={labels.title}
      aria-busy={running}
      className="space-y-4 rounded-xl border border-zinc-200 p-4"
    >
      <div>
        <h3 className="text-sm font-semibold text-zinc-900">{labels.title}</h3>
        <p className="mt-1 text-xs text-zinc-500">{labels.hint}</p>
      </div>

      <div>
        <label htmlFor="analysis-expectation" className="text-xs font-medium text-zinc-700">
          {labels.expectationLabel}
        </label>
        <textarea
          id="analysis-expectation"
          value={expectation}
          maxLength={RESPONSE_ANALYSIS_EXPECTATION_MAX}
          rows={2}
          disabled={running}
          aria-describedby="analysis-privacy analysis-cost"
          onChange={(event) => {
            setExpectation(event.target.value);
            setError(null);
            setReused(false);
          }}
          placeholder={labels.expectationPlaceholder}
          className="mt-1 w-full rounded-lg border border-zinc-300 p-2 text-sm text-zinc-900 focus:border-brand-500 focus:outline-none"
        />
        <p id="analysis-privacy" className="mt-1 text-xs text-zinc-500">
          {labels.privacy}
        </p>
        <p id="analysis-cost" className="mt-1 text-xs font-medium text-zinc-700">
          {state.credits > 0 ? fill(labels.cost, { credits: state.credits }) : labels.costFree}
        </p>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={running}
          className={`${buttonClass('primary', 'sm')} mt-3`}
        >
          {running ? (
            <span className="inline-flex items-center gap-2">
              <Spinner className="size-4" />
              {labels.running}
            </span>
          ) : (
            labels.submit
          )}
        </button>
      </div>

      <p role="status" aria-live="polite" className="sr-only">
        {running ? labels.running : ''}
      </p>
      {error && <Alert tone="error">{error}</Alert>}
      {reused && (
        <p role="status" className="rounded-lg bg-zinc-50 p-3 text-xs text-zinc-600">
          {labels.reused}
        </p>
      )}

      {state.items.length > 0 && (
        <div className="space-y-3">
          <h4 className="text-xs font-semibold text-zinc-500 uppercase">{labels.previousTitle}</h4>
          {state.items.map((item) => (
            <AnalysisCard key={item.id} labels={labels} analysis={item} />
          ))}
          <p className="text-xs text-zinc-500">{labels.disclaimer}</p>
        </div>
      )}
    </section>
  );
}
