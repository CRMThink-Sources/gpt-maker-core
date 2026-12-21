'use client';

import {
  RESULTS_DEFAULT_DAYS,
  RESULTS_PERIODS,
  type AgentResultsView,
  type ResultsPeriod,
} from '@gptmaker/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Card, EmptyState, Loading } from '@/components/ui';
import { useErrorMessage, useFormat, useT } from '@/i18n';
import { resultsClient } from '@/lib/agent-results';
import { heatLevel, percent } from '@/lib/agent-results-logic';
import { errorMessage } from '@/lib/agents';
import { useAppSession } from '../../../session-provider';
import { useAgent } from '../agent-context';

/** Cor de cada nível do mapa de calor (0 = sem conversas). */
const HEAT_CLASS = [
  'bg-zinc-100',
  'bg-brand-100',
  'bg-brand-300',
  'bg-brand-500',
  'bg-brand-700',
] as const;

const HOURS = Array.from({ length: 24 }, (_, h) => h);

function NumberCard({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <Card className="p-4">
      <p className="text-sm text-zinc-500">{label}</p>
      <p className="mt-1 text-3xl font-semibold text-zinc-900">{value}</p>
      {hint && <p className="mt-1 text-sm text-zinc-500">{hint}</p>}
    </Card>
  );
}

/** Painel de resultados do agente (spec agent-results-panel); vale para os dois motores. */
export default function AgentResultsPage() {
  const { agent } = useAgent();
  const { api } = useAppSession();
  const t = useT('results');
  const format = useFormat();
  const translateError = useErrorMessage('results');
  const [days, setDays] = useState<ResultsPeriod>(RESULTS_DEFAULT_DAYS);
  const [data, setData] = useState<AgentResultsView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const mine = ++requestId.current;
    setLoading(true);
    setError(null);
    // Números do período anterior não podem passar por atuais enquanto a nova resposta não chega.
    setData(null);
    try {
      const view = await resultsClient(api, agent.id).get(days);
      if (mine === requestId.current) setData(view);
    } catch (e) {
      if (mine === requestId.current)
        setError(errorMessage(e, t('page.loadFailed'), translateError));
    } finally {
      if (mine === requestId.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- o idioma não refaz a leitura
  }, [api, agent.id, days]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial e a cada período
    void load();
  }, [load]);

  const max = data ? Math.max(0, ...data.heatmap.flat()) : 0;
  const maxReason = data ? Math.max(1, ...data.handoffsByReason.map((r) => r.count)) : 1;

  return (
    <div className="space-y-6">
      <div role="group" aria-label={t('page.periodLabel')} className="flex gap-2">
        {RESULTS_PERIODS.map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={days === p}
            onClick={() => setDays(p)}
            className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
              days === p
                ? 'border-brand-600 bg-brand-50 text-brand-700'
                : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50'
            }`}
          >
            {t(`page.period.${p}`)}
          </button>
        ))}
      </div>

      {error && <Alert tone="error">{error}</Alert>}
      {loading && !data && !error && <Loading />}

      {data && data.conversations === 0 && (
        <EmptyState
          icon={null}
          title={t('page.emptyTitle')}
          description={t('page.emptyDescription')}
        />
      )}

      {data && data.conversations > 0 && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <NumberCard label={t('cards.conversations')} value={data.conversations} />
            <NumberCard
              label={t('cards.withoutHandoff')}
              value={data.withoutHandoff}
              hint={`${percent(data.withoutHandoff, data.conversations)}%`}
            />
            <NumberCard
              label={t('cards.handedOff')}
              value={data.handedOff}
              hint={`${percent(data.handedOff, data.conversations)}%`}
            />
            <NumberCard label={t('cards.repliedMessages')} value={data.repliedMessages} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <h2 className="text-sm font-semibold text-zinc-900">{t('reasons.title')}</h2>
              {data.handoffsByReason.length === 0 ? (
                <p className="mt-3 text-sm text-zinc-500">{t('reasons.empty')}</p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {data.handoffsByReason.map((r) => (
                    <li key={r.reason}>
                      <div className="flex justify-between text-sm">
                        <span data-testid="reason-label">{t(`reasons.${r.reason}`)}</span>
                        <span className="font-medium text-zinc-700">{r.count}</span>
                      </div>
                      <div className="mt-1 h-2 rounded-full bg-zinc-100">
                        <div
                          className="h-2 rounded-full bg-brand-500"
                          style={{ width: `${percent(r.count, maxReason)}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-4 text-xs text-zinc-500">
                {data.trackingSince
                  ? t('page.trackingSince', {
                      date: format.dateTime(new Date(data.trackingSince), { dateStyle: 'short' }),
                    })
                  : t('page.trackingNone')}
              </p>
            </Card>

            <Card className="p-4">
              <h2 className="text-sm font-semibold text-zinc-900">{t('heatmap.title')}</h2>
              <div className="mt-3 overflow-x-auto">
                <table className="border-separate border-spacing-0.5 text-xs text-zinc-500">
                  <thead>
                    <tr>
                      <th scope="col">
                        <span className="sr-only">{t('heatmap.dayColumn')}</span>
                      </th>
                      {HOURS.map((h) => (
                        <th key={h} scope="col" className="w-4 min-w-4 font-normal">
                          {h % 3 === 0 ? h : <span className="sr-only">{h}</span>}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.heatmap.map((row, d) => (
                      <tr key={d}>
                        <th scope="row" className="pr-2 text-left font-normal">
                          {t(`heatmap.days.${d}`)}
                        </th>
                        {row.map((count, h) => (
                          <td
                            key={h}
                            title={t('heatmap.cell', {
                              day: t(`heatmap.days.${d}`),
                              hour: h,
                              count,
                            })}
                            className={`h-4 rounded-sm ${HEAT_CLASS[heatLevel(count, max)]}`}
                          >
                            <span className="sr-only">{count}</span>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-xs text-zinc-500">
                {t('heatmap.timezone', { timezone: data.timezone })}
              </p>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
