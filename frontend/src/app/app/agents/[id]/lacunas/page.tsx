'use client';

import type { AgentGapView, GapState, TrainingView } from '@gptmaker/contracts';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { QuestionIcon } from '@/components/icons';
import { Alert, Badge, buttonClass, Card, EmptyState, Loading } from '@/components/ui';
import { useErrorMessage, useFormat, useT } from '@/i18n';
import { GAPS_CHANGED_EVENT, gapsClient } from '@/lib/agent-gaps';
import { errorMessage } from '@/lib/agents';
import { useAppSession } from '../../../session-provider';
import { inputClass } from '../../agent-fields';
import { useAgent } from '../agent-context';
import { AddTrainingModal } from '../trainings/add-training-modal';

const FILTERS: Array<GapState | 'TODAS'> = ['PENDENTE', 'RESOLVIDA', 'IGNORADA', 'TODAS'];
const SEARCH_DEBOUNCE_MS = 300;
const SEARCH_CAP = 500;

const STATE_TONE = { PENDENTE: 'amber', RESOLVIDA: 'green', IGNORADA: 'zinc' } as const;

/** Treinamento criado a partir de uma lacuna, à espera de ser ligado a ela (spec agent-unanswered-questions). */
interface Unlinked {
  gap: AgentGapView;
  trainingId: string;
}

export default function AgentGapsPage() {
  const { agent } = useAgent();
  const { api, session } = useAppSession();
  const t = useT('gaps');
  const format = useFormat();
  const translateError = useErrorMessage('gaps');
  const client = useCallback(() => gapsClient(api, agent.id), [api, agent.id]);

  const [state, setState] = useState<GapState | 'TODAS'>('PENDENTE');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<AgentGapView[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [view, setView] = useState<{
    recording: string;
    retentionDays: number;
    searchCapped: boolean;
    pendingCount: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [creating, setCreating] = useState<AgentGapView | null>(null);
  const [unlinked, setUnlinked] = useState<Unlinked | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    const mine = ++requestId.current;
    setLoading(true);
    setError(null);
    setItems([]);
    setCursor(null);
    try {
      const page = await client().list({ state, q: query });
      if (mine !== requestId.current) return;
      setItems(page.items);
      setCursor(page.nextCursor);
      setView(page);
    } catch (e) {
      if (mine === requestId.current)
        setError(errorMessage(e, t('page.loadFailed'), translateError));
    } finally {
      if (mine === requestId.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- o idioma não refaz a leitura
  }, [client, state, query]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial e a cada filtro
    void load();
  }, [load]);

  async function loadMore() {
    if (!cursor) return;
    const mine = requestId.current;
    setLoadingMore(true);
    try {
      const page = await client().list({ state, q: query, cursor });
      // Filtro trocado no meio: a página antiga não pertence à lista nova.
      if (mine !== requestId.current) return;
      setItems((current) => [...current, ...page.items]);
      setCursor(page.nextCursor);
    } catch (e) {
      if (mine === requestId.current)
        setActionError(errorMessage(e, t('page.loadFailed'), translateError));
    } finally {
      setLoadingMore(false);
    }
  }

  /** Aplica a lacuna devolvida pelo servidor: sai da lista se o filtro não a inclui mais. */
  function applyResult(updated: AgentGapView) {
    setItems((current) =>
      current.flatMap((item) => {
        if (item.id !== updated.id) return [item];
        return state === 'TODAS' || state === updated.state ? [updated] : [];
      }),
    );
    void client()
      .list({ state: 'PENDENTE', limit: 1 })
      .then((page) => setView((v) => (v ? { ...v, pendingCount: page.pendingCount } : v)))
      .catch(() => undefined);
    // O selo da aba (no layout) recontra pendentes.
    window.dispatchEvent(new Event(GAPS_CHANGED_EVENT));
  }

  async function act(gap: AgentGapView, action: 'ignore' | 'reopen') {
    if (busyId) return;
    setActionError(null);
    setBusyId(gap.id);
    try {
      applyResult(await client()[action](gap.id));
    } catch (e) {
      setActionError(errorMessage(e, t('actionFailed'), translateError));
    } finally {
      setBusyId(null);
    }
  }

  async function link(target: Unlinked) {
    setLinkError(null);
    setRetrying(true);
    try {
      applyResult(await client().resolve(target.gap.id, target.trainingId));
      setUnlinked(null);
    } catch (e) {
      // Lacuna já resolvida por outro treinamento ou apagada: tentar de novo não adianta.
      const code = (e as { code?: string } | null)?.code;
      const final = code === 'GAP_ALREADY_RESOLVED' || code === 'GAP_NOT_FOUND';
      setUnlinked(final ? null : target);
      setLinkError(
        final
          ? errorMessage(e, t('create.resolveFailed'), translateError)
          : t('create.resolveFailed'),
      );
    } finally {
      setRetrying(false);
    }
  }

  function trainingCreated(gap: AgentGapView, training: TrainingView) {
    setCreating(null);
    void link({ gap, trainingId: training.id });
  }

  const base = `/app/agents/${agent.id}`;
  const filtered = state !== 'PENDENTE' || query.trim() !== '';

  return (
    <>
      <div className="mb-4">
        <h2 className="text-base font-semibold text-zinc-900">{t('page.title')}</h2>
        <p className="mt-1 text-sm text-zinc-500">{t('page.description')}</p>
        {view && (
          <p className="mt-1 text-xs text-zinc-400">
            {t('page.retention', { days: view.retentionDays })}
          </p>
        )}
      </div>

      {view && view.recording !== 'ACTIVE' && (
        <Alert tone="warning" className="mb-4">
          {t(`recording.${view.recording}`)}
        </Alert>
      )}
      {error && (
        <Alert tone="error" className="mb-4">
          {error}
        </Alert>
      )}
      {actionError && (
        <Alert tone="error" className="mb-4">
          {actionError}
        </Alert>
      )}
      {linkError && (
        <Alert tone="error" className="mb-4">
          <span>{linkError}</span>
          {unlinked && (
            <button
              type="button"
              disabled={retrying}
              onClick={() => void link(unlinked)}
              className="ml-3 font-medium underline"
            >
              {retrying ? t('create.retrying') : t('create.retry')}
            </button>
          )}
        </Alert>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('page.searchPlaceholder')}
          aria-label={t('page.searchLabel')}
          className={`${inputClass} mt-0 min-w-56 flex-1`}
        />
        <select
          aria-label={t('page.stateLabel')}
          value={state}
          onChange={(e) => setState(e.target.value as GapState | 'TODAS')}
          className={`${inputClass} mt-0 w-auto!`}
        >
          {FILTERS.map((value) => (
            <option key={value} value={value}>
              {t(`states.${value}`)}
            </option>
          ))}
        </select>
        {view && view.pendingCount > 0 && (
          <span className="text-sm text-zinc-500">
            {t('page.pending', { count: view.pendingCount })}
          </span>
        )}
      </div>

      {view?.searchCapped && (
        <Alert tone="warning" className="mb-4">
          {t('page.searchCapped', { count: SEARCH_CAP })}
        </Alert>
      )}

      {loading ? (
        <Loading />
      ) : items.length === 0 && !error ? (
        <Card>
          <EmptyState
            icon={<QuestionIcon className="size-6" />}
            title={filtered ? t('page.emptySearch') : t('page.emptyTitle')}
            description={filtered ? undefined : t('page.emptyDescription')}
          />
        </Card>
      ) : (
        <ul className="space-y-3">
          {items.map((gap) => (
            <li key={gap.id}>
              <Card className="p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={STATE_TONE[gap.state]}>{t(`states.${gap.state}`)}</Badge>
                  <span className="text-xs text-zinc-500">{t(`reasons.${gap.reason}`)}</span>
                  <span className="ml-auto text-xs text-zinc-400">
                    {t('item.lastSeen', {
                      date: format.dateTime(new Date(gap.lastSeenAt), { dateStyle: 'short' }),
                    })}
                  </span>
                </div>
                <p className="mt-2 text-sm font-medium text-zinc-900">{gap.question}</p>
                {gap.state === 'RESOLVIDA' && gap.resolvedAt && (
                  <p className="mt-1 text-xs text-zinc-500">
                    {t('item.resolvedOn', {
                      date: format.dateTime(new Date(gap.resolvedAt), { dateStyle: 'short' }),
                    })}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {gap.dialogAvailable && (
                    <Link
                      href={`${base}/chats/${encodeURIComponent(gap.dialogId)}`}
                      className={buttonClass('secondary')}
                    >
                      {t('item.viewChat')}
                    </Link>
                  )}
                  {gap.state === 'RESOLVIDA' && gap.trainingId && (
                    <Link href={`${base}/trainings`} className={buttonClass('secondary')}>
                      {t('item.viewTraining')}
                    </Link>
                  )}
                  {session.canManage && gap.state !== 'RESOLVIDA' && (
                    <>
                      {gap.state === 'IGNORADA' ? (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void act(gap, 'reopen')}
                          className={buttonClass('secondary')}
                        >
                          {t('item.reopen')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void act(gap, 'ignore')}
                          className={buttonClass('secondary')}
                        >
                          {t('item.ignore')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setCreating(gap)}
                        className={buttonClass('primary')}
                      >
                        {t('item.createTraining')}
                      </button>
                    </>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {cursor && !loading && (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadMore()}
            className={buttonClass('secondary')}
          >
            {loadingMore ? t('page.loading') : t('page.loadMore')}
          </button>
        </div>
      )}

      {creating && (
        <AddTrainingModal
          agentId={agent.id}
          mediaAllowed={false}
          context={{ question: creating.question }}
          onClose={() => setCreating(null)}
          onCreated={(training) => trainingCreated(creating, training)}
        />
      )}
    </>
  );
}
