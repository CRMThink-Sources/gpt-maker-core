'use client';

import {
  BROADCAST_MESSAGE_MAX,
  BROADCAST_TENANTS_MAX,
  type BroadcastAudienceRow,
  type Locale,
  type SubscriptionStatusView,
} from '@gptmaker/contracts';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '@/components/modal';
import { Alert, Badge, buttonClass, Card, Spinner } from '@/components/ui';
import {
  broadcastsApi,
  createBroadcastBody,
  EMPTY_FILTER_FORM,
  EMPTY_MESSAGES,
  type FilterForm,
  hasAdvancedCriteria,
  isFilterEmpty,
  languageSummary,
  LOCALE_LABELS,
  type MessagesForm,
  QUICK_FILTERS,
  sendProblem,
  SUBSCRIPTION_LABELS,
  toAudienceFilter,
  toAudienceRow,
} from '@/lib/broadcasts';
import { ApiRequestError } from '@/lib/platform-session';
import { Field, inputClass } from '../../app/agents/agent-fields';
import { useAdmin, useOperator } from '../admin-provider';
import { dateTime } from '../tenants/shared';

function failure(e: unknown, fallback: string): string {
  return e instanceof ApiRequestError && !e.code.startsWith('HTTP_') ? e.message : fallback;
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

const LOCALES: Locale[] = ['pt-BR', 'en', 'es'];
const STATUSES = Object.keys(SUBSCRIPTION_LABELS) as SubscriptionStatusView[];
const PREVIEW_DELAY_MS = 300;

type Mode = 'FILTER' | 'MANUAL';

interface PreviewState {
  /** Filtro (serializado) a que este resultado pertence. */
  key: string;
  total: number;
  tenants: BroadcastAudienceRow[];
  error: string | null;
}

function plural(count: number): string {
  return `${count} ${count === 1 ? 'portal' : 'portais'}`;
}

function chipClass(on: boolean): string {
  return `rounded-full border px-3 py-1 text-sm transition ${
    on
      ? 'border-zinc-900 bg-zinc-900 text-white'
      : 'border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50'
  }`;
}

function Check({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: string;
}) {
  return (
    <label className="flex items-center gap-2 text-sm text-zinc-800">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 rounded border-zinc-300"
      />
      {children}
    </label>
  );
}

function DaysInput({
  label,
  value,
  onChange,
  min = 0,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: number;
}) {
  return (
    <label className="flex items-center gap-2 text-sm text-zinc-800">
      {label}
      <input
        type="number"
        min={min}
        inputMode="numeric"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className="h-8 w-20 rounded-lg border border-zinc-300 bg-white px-2 text-sm"
      />
    </label>
  );
}

function AudienceTable({
  rows,
  onRemove,
}: {
  rows: BroadcastAudienceRow[];
  onRemove: (id: string) => void;
}) {
  return (
    <div className="max-h-80 overflow-auto rounded-lg border border-zinc-200">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-zinc-50 text-xs text-zinc-500">
          <tr>
            <th className="px-3 py-2 font-medium">Portal</th>
            <th className="px-3 py-2 font-medium">Idioma</th>
            <th className="px-3 py-2 font-medium">Instalado em</th>
            <th className="px-3 py-2 font-medium">Assinatura</th>
            <th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {rows.map((row) => (
            <tr key={row.id}>
              <td className="px-3 py-2 text-zinc-800">
                {row.domain} <span className="text-zinc-400">· {row.tenantCode}</span>
              </td>
              <td className="px-3 py-2 text-zinc-600">{LOCALE_LABELS[row.locale]}</td>
              <td className="px-3 py-2 text-zinc-600">{dateTime(row.installedAt)}</td>
              <td className="px-3 py-2">
                {row.subscriptionStatus ? (
                  <Badge tone="brand">{SUBSCRIPTION_LABELS[row.subscriptionStatus]}</Badge>
                ) : (
                  <Badge tone="zinc">Sem assinatura</Badge>
                )}
              </td>
              <td className="px-3 py-2 text-right">
                <button
                  type="button"
                  onClick={() => onRemove(row.id)}
                  aria-label={`Remover ${row.domain}`}
                  className={buttonClass('ghost-danger', 'sm')}
                >
                  Remover
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Nova campanha: texto por idioma, público (filtro ao vivo ou escolha manual), resumo e confirmação. */
export function NewBroadcast({ onSent }: { onSent: (message: string) => void }) {
  const { api } = useAdmin();
  const operator = useOperator();
  const canSend = operator.role === 'ADMIN';

  const [title, setTitle] = useState('');
  const [messages, setMessages] = useState<MessagesForm>(EMPTY_MESSAGES);
  const [lang, setLang] = useState<Locale>('pt-BR');
  const [mode, setMode] = useState<Mode>('FILTER');
  const [filterForm, setFilterForm] = useState<FilterForm>(EMPTY_FILTER_FORM);
  const [showMore, setShowMore] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  /** Portais tirados da lista do filtro; continuam fora mesmo quando o filtro é refeito. */
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [manual, setManual] = useState<BroadcastAudienceRow[]>([]);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<BroadcastAudienceRow[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Chave do envio: a mesma enquanto o conteúdo não muda, para o reenvio não duplicar. */
  const attempt = useRef<{ signature: string; key: string } | null>(null);

  const filter = useMemo(() => toAudienceFilter(filterForm), [filterForm]);
  const filterKey = JSON.stringify(filter);
  const filterEmpty = isFilterEmpty(filter);
  const moreOpen = showMore || hasAdvancedCriteria(filterForm);

  // Consulta ao vivo: espera o operador parar de mexer nos critérios antes de perguntar ao servidor.
  useEffect(() => {
    if (mode !== 'FILTER' || filterKey === '{}') return;
    let cancelled = false;
    const timer = setTimeout(() => {
      broadcastsApi
        .previewAudience(api, JSON.parse(filterKey) as ReturnType<typeof toAudienceFilter>)
        .then((result) => {
          if (!cancelled) setPreview({ key: filterKey, ...result, error: null });
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          setPreview({
            key: filterKey,
            total: 0,
            tenants: [],
            error: failure(e, 'Não foi possível buscar os portais do filtro.'),
          });
        });
    }, PREVIEW_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, filterKey, mode]);

  const readyPreview = !filterEmpty && preview?.key === filterKey ? preview : null;
  const loadingPreview = mode === 'FILTER' && !filterEmpty && readyPreview === null;
  const filterRows = useMemo(
    () => (readyPreview ? readyPreview.tenants.filter((row) => !excluded.has(row.id)) : []),
    [readyPreview, excluded],
  );
  const selected = mode === 'FILTER' ? filterRows : manual;
  const truncated = readyPreview !== null && readyPreview.total > readyPreview.tenants.length;

  const problem =
    sendProblem({ title, messages, selectedCount: selected.length }) ??
    (loadingPreview ? 'Aguarde a lista de portais carregar.' : null);
  const summary = languageSummary(selected, messages);

  async function search(event: FormEvent) {
    event.preventDefault();
    const text = query.trim();
    if (!text) return;
    setSearching(true);
    setError(null);
    try {
      setFound((await broadcastsApi.searchTenants(api, text)).map(toAudienceRow));
    } catch (e) {
      setError(failure(e, 'Não foi possível buscar os portais.'));
    } finally {
      setSearching(false);
    }
  }

  function add(row: BroadcastAudienceRow) {
    setManual((current) => (current.some((r) => r.id === row.id) ? current : [...current, row]));
  }

  function remove(id: string) {
    if (mode === 'FILTER') setExcluded((current) => new Set(current).add(id));
    else setManual((current) => current.filter((row) => row.id !== id));
  }

  function copyFilterToManual() {
    setManual(filterRows);
    setMode('MANUAL');
  }

  async function send() {
    const body = createBroadcastBody({
      idempotencyKey: '',
      title,
      messages,
      selected,
      filter: mode === 'FILTER' ? filter : null,
    });
    const signature = JSON.stringify({ ...body, idempotencyKey: '' });
    if (attempt.current?.signature !== signature) {
      attempt.current = { signature, key: crypto.randomUUID() };
    }
    setSending(true);
    setError(null);
    try {
      const created = await broadcastsApi.create(api, {
        ...body,
        idempotencyKey: attempt.current.key,
      });
      attempt.current = null;
      setConfirming(false);
      setTitle('');
      setMessages(EMPTY_MESSAGES);
      setLang('pt-BR');
      setFilterForm(EMPTY_FILTER_FORM);
      setPreview(null);
      setExcluded(new Set());
      setManual([]);
      setFound(null);
      setQuery('');
      onSent(`Campanha “${created.title}” enviada para ${created.tenantCount} portais.`);
    } catch (e) {
      setConfirming(false);
      setError(failure(e, 'Não foi possível enviar a campanha. Tente de novo.'));
    } finally {
      setSending(false);
    }
  }

  const manualIds = new Set(manual.map((row) => row.id));

  return (
    <div className="space-y-6">
      {error && <Alert tone="error">{error}</Alert>}

      <Card className="space-y-4 p-5">
        <h2 className="text-base font-semibold text-zinc-900">Mensagem</h2>
        <Field label="Título (uso interno, não é enviado ao cliente)">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={120}
            className={inputClass}
          />
        </Field>
        <div role="tablist" aria-label="Idioma do texto" className="flex gap-2">
          {LOCALES.map((locale) => (
            <button
              key={locale}
              type="button"
              role="tab"
              aria-selected={lang === locale}
              onClick={() => setLang(locale)}
              className={chipClass(lang === locale)}
            >
              {LOCALE_LABELS[locale]}
              {locale !== 'pt-BR' && messages[locale].trim() !== '' && ' ✓'}
            </button>
          ))}
        </div>
        <Field
          label={
            lang === 'pt-BR'
              ? `${LOCALE_LABELS[lang]} (obrigatório)`
              : `${LOCALE_LABELS[lang]} (opcional)`
          }
          hint={
            lang === 'pt-BR'
              ? 'Portais sem texto no idioma deles recebem este.'
              : 'Sem texto aqui, os portais neste idioma recebem o texto em português.'
          }
        >
          <textarea
            value={messages[lang]}
            onChange={(e) => setMessages({ ...messages, [lang]: e.target.value })}
            rows={4}
            className={inputClass}
          />
          <span className="mt-1 block text-right text-xs text-zinc-500">
            {messages[lang].trim().length}/{BROADCAST_MESSAGE_MAX}
          </span>
        </Field>
        <p className="text-xs text-zinc-500">
          A mensagem sai com o prefixo “ThinkFlow AI:” e aceita o formato de texto do Bitrix24 (ex.:
          [B]negrito[/B]).
        </p>
      </Card>

      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-zinc-900">Público</h2>
          <div role="group" aria-label="Como escolher o público" className="flex gap-2">
            <button
              type="button"
              aria-pressed={mode === 'FILTER'}
              onClick={() => setMode('FILTER')}
              className={chipClass(mode === 'FILTER')}
            >
              Por filtro
            </button>
            <button
              type="button"
              aria-pressed={mode === 'MANUAL'}
              onClick={() => setMode('MANUAL')}
              className={chipClass(mode === 'MANUAL')}
            >
              Escolher portais
            </button>
          </div>
        </div>

        {mode === 'FILTER' ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {QUICK_FILTERS.map((quick) => (
                <button
                  key={quick.id}
                  type="button"
                  aria-pressed={quick.isOn(filterForm)}
                  onClick={() => setFilterForm((form) => quick.toggle(form))}
                  className={chipClass(quick.isOn(filterForm))}
                >
                  {quick.label}
                </button>
              ))}
              <button
                type="button"
                aria-expanded={moreOpen}
                onClick={() => setShowMore((open) => !open)}
                className={buttonClass('ghost', 'sm')}
              >
                Mais filtros ▾
              </button>
            </div>

            {moreOpen && (
              <div className="space-y-3 rounded-lg border border-zinc-200 p-4">
                <DaysInput
                  label="Instalado há pelo menos (dias)"
                  value={filterForm.installedAtLeastDays}
                  onChange={(installedAtLeastDays) =>
                    setFilterForm({ ...filterForm, installedAtLeastDays })
                  }
                />
                <DaysInput
                  label="Sem mensagens há (dias)"
                  min={1}
                  value={filterForm.noMessagesForDays}
                  onChange={(noMessagesForDays) =>
                    setFilterForm({ ...filterForm, noMessagesForDays })
                  }
                />
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  <span className="text-sm text-zinc-600">Assinatura:</span>
                  {STATUSES.map((status) => (
                    <Check
                      key={status}
                      checked={filterForm.subscriptionStatus.includes(status)}
                      onChange={() =>
                        setFilterForm({
                          ...filterForm,
                          subscriptionStatus: toggle(filterForm.subscriptionStatus, status),
                        })
                      }
                    >
                      {SUBSCRIPTION_LABELS[status]}
                    </Check>
                  ))}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  <span className="text-sm text-zinc-600">Idioma do portal:</span>
                  {LOCALES.map((locale) => (
                    <Check
                      key={locale}
                      checked={filterForm.locales.includes(locale)}
                      onChange={() =>
                        setFilterForm({
                          ...filterForm,
                          locales: toggle(filterForm.locales, locale),
                        })
                      }
                    >
                      {LOCALE_LABELS[locale]}
                    </Check>
                  ))}
                </div>
              </div>
            )}

            {filterEmpty ? (
              <p className="rounded-lg border border-dashed border-zinc-300 px-3 py-4 text-sm text-zinc-500">
                Escolha um atalho ou abra “Mais filtros” para ver os portais.
              </p>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-medium text-zinc-800">
                    {loadingPreview && <Spinner className="size-4" />}
                    <span>
                      {loadingPreview
                        ? 'Buscando portais…'
                        : `${plural(filterRows.length)} no público`}
                    </span>
                    {readyPreview && excluded.size > 0 && (
                      <button
                        type="button"
                        onClick={() => setExcluded(new Set())}
                        className={buttonClass('ghost', 'sm')}
                      >
                        Restaurar removidos
                      </button>
                    )}
                  </div>
                  {readyPreview && filterRows.length > 0 && (
                    <button
                      type="button"
                      onClick={copyFilterToManual}
                      className={buttonClass('ghost', 'sm')}
                    >
                      Copiar os {filterRows.length} portais para a lista manual
                    </button>
                  )}
                </div>
                {readyPreview?.error && <Alert tone="error">{readyPreview.error}</Alert>}
                {truncated && readyPreview && (
                  <Alert tone="warning">
                    O filtro encontrou {readyPreview.total} portais; a lista mostra os{' '}
                    {readyPreview.tenants.length} mais recentes (máximo de {BROADCAST_TENANTS_MAX}{' '}
                    por campanha). Refine o filtro para alcançar os demais.
                  </Alert>
                )}
                {readyPreview && !readyPreview.error && filterRows.length === 0 && (
                  <p className="rounded-lg border border-dashed border-zinc-300 px-3 py-4 text-sm text-zinc-500">
                    Nenhum portal corresponde a este filtro.
                  </p>
                )}
                {filterRows.length > 0 && <AudienceTable rows={filterRows} onRemove={remove} />}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <form onSubmit={(e) => void search(e)} className="space-y-2">
              <label className="block text-sm font-medium text-zinc-800" htmlFor="portal-search">
                Buscar portal
              </label>
              <div className="flex gap-2">
                <input
                  id="portal-search"
                  type="search"
                  placeholder="Domínio ou código do portal"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="block h-9 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm"
                />
                <button type="submit" disabled={searching} className={buttonClass('secondary')}>
                  {searching && <Spinner className="size-4" />}
                  Buscar
                </button>
              </div>
              {found && (
                <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200">
                  {found.length === 0 && (
                    <li className="px-3 py-2 text-sm text-zinc-500">Nenhum portal encontrado.</li>
                  )}
                  {found.map((row) => (
                    <li key={row.id} className="flex items-center justify-between gap-3 px-3 py-2">
                      <span className="min-w-0 truncate text-sm text-zinc-800">
                        {row.domain} <span className="text-zinc-400">· {row.tenantCode}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => add(row)}
                        disabled={manualIds.has(row.id)}
                        aria-label={`Adicionar ${row.domain}`}
                        className={buttonClass('ghost', 'sm')}
                      >
                        {manualIds.has(row.id) ? 'Adicionado' : 'Adicionar'}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </form>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium text-zinc-800">
                Portais escolhidos ({manual.length})
              </h3>
              {manual.length > 0 && (
                <button
                  type="button"
                  onClick={() => setManual([])}
                  className={buttonClass('ghost', 'sm')}
                >
                  Limpar lista
                </button>
              )}
            </div>
            {manual.length === 0 ? (
              <p className="rounded-lg border border-dashed border-zinc-300 px-3 py-4 text-sm text-zinc-500">
                Nenhum portal escolhido. Busque pelo domínio ou código.
              </p>
            ) : (
              <AudienceTable rows={manual} onRemove={remove} />
            )}
          </div>
        )}
      </Card>

      <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white/95 px-4 py-3 shadow-sm backdrop-blur">
        <span className="text-sm text-zinc-600">
          {!canSend
            ? 'Só administradores disparam campanhas.'
            : (problem ??
              `${plural(summary.total)} · ${LOCALES.map(
                (locale) => `${summary.byLocale[locale]} em ${LOCALE_LABELS[locale].toLowerCase()}`,
              ).join(' · ')}`)}
        </span>
        <button
          type="button"
          onClick={() => setConfirming(true)}
          disabled={!canSend || problem !== null}
          className={buttonClass()}
        >
          Revisar e enviar
        </button>
      </div>

      {confirming && (
        <Modal
          title="Confirmar envio"
          description="Confira o público e o texto. O envio não pode ser cancelado depois."
          onRequestClose={() => !sending && setConfirming(false)}
          footer={
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                disabled={sending}
                className={buttonClass('secondary')}
              >
                Voltar
              </button>
              <button
                type="button"
                onClick={() => void send()}
                disabled={sending}
                className={buttonClass()}
              >
                {sending && <Spinner className="size-4" />}
                Enviar para {summary.total} {summary.total === 1 ? 'portal' : 'portais'}
              </button>
            </div>
          }
        >
          <div className="space-y-4 text-sm text-zinc-800">
            <p>
              <strong>{summary.total}</strong> {summary.total === 1 ? 'portal' : 'portais'}:{' '}
              {LOCALES.map(
                (locale) => `${summary.byLocale[locale]} em ${LOCALE_LABELS[locale].toLowerCase()}`,
              ).join(', ')}
              .
            </p>
            {summary.withoutTranslation > 0 && (
              <Alert tone="warning">
                {summary.withoutTranslation}{' '}
                {summary.withoutTranslation === 1
                  ? 'portal não tem texto no idioma dele e recebe'
                  : 'portais não têm texto no idioma deles e recebem'}{' '}
                a mensagem em português.
              </Alert>
            )}
            <div>
              <p className="mb-1 text-xs font-medium text-zinc-500">Texto em português</p>
              <p className="whitespace-pre-wrap rounded-lg bg-zinc-50 p-3">
                ThinkFlow AI: {messages['pt-BR'].trim()}
              </p>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
