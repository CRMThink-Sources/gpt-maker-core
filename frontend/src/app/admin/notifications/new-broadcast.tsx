'use client';

import {
  BROADCAST_MESSAGE_MAX,
  BROADCAST_TENANTS_MAX,
  type BroadcastAudienceFilter,
  type BroadcastAudienceRow,
  type Locale,
  type SubscriptionStatusView,
} from '@gptmaker/contracts';
import { type FormEvent, useRef, useState } from 'react';
import { Modal } from '@/components/modal';
import { Alert, Badge, buttonClass, Card, Spinner } from '@/components/ui';
import {
  broadcastsApi,
  createBroadcastBody,
  EMPTY_FILTER_FORM,
  EMPTY_MESSAGES,
  type FilterForm,
  isFilterEmpty,
  languageSummary,
  LOCALE_LABELS,
  type MessagesForm,
  sendProblem,
  SUBSCRIPTION_LABELS,
  toAudienceFilter,
  toAudienceRow,
  TRIAL_NOT_ACTIVATED_FORM,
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

/** Nova campanha: texto por idioma, público (filtro e/ou à mão), resumo e confirmação. */
export function NewBroadcast({ onSent }: { onSent: (message: string) => void }) {
  const { api } = useAdmin();
  const operator = useOperator();
  const canSend = operator.role === 'ADMIN';

  const [title, setTitle] = useState('');
  const [messages, setMessages] = useState<MessagesForm>(EMPTY_MESSAGES);
  const [filterForm, setFilterForm] = useState<FilterForm>(EMPTY_FILTER_FORM);
  const [selected, setSelected] = useState<BroadcastAudienceRow[]>([]);
  /** Filtro que originou a lista (some quando o operador monta tudo à mão). */
  const [appliedFilter, setAppliedFilter] = useState<BroadcastAudienceFilter | null>(null);
  const [matched, setMatched] = useState<number | null>(null);
  const [applying, setApplying] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<BroadcastAudienceRow[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Chave do envio: a mesma enquanto o conteúdo não muda, para o reenvio não duplicar. */
  const attempt = useRef<{ signature: string; key: string } | null>(null);

  const problem = sendProblem({ title, messages, selectedCount: selected.length });
  const summary = languageSummary(selected, messages);

  async function applyFilter() {
    const filter = toAudienceFilter(filterForm);
    if (isFilterEmpty(filter)) {
      setError('Marque ao menos um critério para filtrar.');
      return;
    }
    setApplying(true);
    setError(null);
    try {
      const preview = await broadcastsApi.previewAudience(api, filter);
      setSelected(preview.tenants);
      setAppliedFilter(filter);
      setMatched(preview.total);
    } catch (e) {
      setError(failure(e, 'Não foi possível buscar os portais do filtro.'));
    } finally {
      setApplying(false);
    }
  }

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
    setSelected((current) => (current.some((r) => r.id === row.id) ? current : [...current, row]));
  }

  function remove(id: string) {
    setSelected((current) => current.filter((row) => row.id !== id));
  }

  function clear() {
    setSelected([]);
    setAppliedFilter(null);
    setMatched(null);
  }

  async function send() {
    const body = createBroadcastBody({
      idempotencyKey: '',
      title,
      messages,
      selected,
      filter: appliedFilter,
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
      setFilterForm(EMPTY_FILTER_FORM);
      clear();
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

  const selectedIds = new Set(selected.map((row) => row.id));
  const truncated = matched !== null && matched > selected.length && appliedFilter !== null;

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
        {LOCALES.map((locale) => (
          <Field
            key={locale}
            label={
              locale === 'pt-BR'
                ? `${LOCALE_LABELS[locale]} (obrigatório)`
                : `${LOCALE_LABELS[locale]} (opcional)`
            }
            hint={
              locale === 'pt-BR' ? 'Portais sem texto no idioma deles recebem este.' : undefined
            }
          >
            <textarea
              value={messages[locale]}
              onChange={(e) => setMessages({ ...messages, [locale]: e.target.value })}
              rows={3}
              className={inputClass}
            />
            <span className="mt-1 block text-right text-xs text-zinc-500">
              {messages[locale].trim().length}/{BROADCAST_MESSAGE_MAX}
            </span>
          </Field>
        ))}
        <p className="text-xs text-zinc-500">
          A mensagem sai com o prefixo “ThinkFlow AI:” e aceita o formato de texto do Bitrix24 (ex.:
          [B]negrito[/B]).
        </p>
      </Card>

      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-zinc-900">Público</h2>
          <button
            type="button"
            onClick={() => setFilterForm(TRIAL_NOT_ACTIVATED_FORM)}
            className={buttonClass('secondary', 'sm')}
          >
            Instalou e não ativou o trial
          </button>
        </div>

        <fieldset className="space-y-3 rounded-lg border border-zinc-200 p-4">
          <legend className="px-1 text-sm font-medium text-zinc-800">Filtrar portais ativos</legend>
          <Check
            checked={filterForm.trialNotActivated}
            onChange={(trialNotActivated) => setFilterForm({ ...filterForm, trialNotActivated })}
          >
            Trial não ativado (sem assinatura registrada)
          </Check>
          <DaysInput
            label="Instalado há pelo menos (dias)"
            value={filterForm.installedAtLeastDays}
            onChange={(installedAtLeastDays) =>
              setFilterForm({ ...filterForm, installedAtLeastDays })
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
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <Check
              checked={filterForm.zeroBalance}
              onChange={(zeroBalance) => setFilterForm({ ...filterForm, zeroBalance })}
            >
              Saldo de créditos zerado
            </Check>
            <Check
              checked={filterForm.noActiveAgent}
              onChange={(noActiveAgent) => setFilterForm({ ...filterForm, noActiveAgent })}
            >
              Sem agente ativo
            </Check>
          </div>
          <DaysInput
            label="Sem mensagens há (dias)"
            min={1}
            value={filterForm.noMessagesForDays}
            onChange={(noMessagesForDays) => setFilterForm({ ...filterForm, noMessagesForDays })}
          />
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <span className="text-sm text-zinc-600">Idioma do portal:</span>
            {LOCALES.map((locale) => (
              <Check
                key={locale}
                checked={filterForm.locales.includes(locale)}
                onChange={() =>
                  setFilterForm({ ...filterForm, locales: toggle(filterForm.locales, locale) })
                }
              >
                {LOCALE_LABELS[locale]}
              </Check>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void applyFilter()}
              disabled={applying}
              className={buttonClass('secondary')}
            >
              {applying && <Spinner className="size-4" />}
              Aplicar filtro
            </button>
            <span className="text-xs text-zinc-500">Substitui a lista de portais abaixo.</span>
          </div>
        </fieldset>

        <form onSubmit={(e) => void search(e)} className="space-y-2">
          <label className="block text-sm font-medium text-zinc-800" htmlFor="portal-search">
            Adicionar portal à mão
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
                    disabled={selectedIds.has(row.id)}
                    aria-label={`Adicionar ${row.domain}`}
                    className={buttonClass('ghost', 'sm')}
                  >
                    {selectedIds.has(row.id) ? 'Adicionado' : 'Adicionar'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </form>

        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-zinc-800">
              Portais selecionados ({selected.length})
            </h3>
            {selected.length > 0 && (
              <button type="button" onClick={clear} className={buttonClass('ghost', 'sm')}>
                Limpar lista
              </button>
            )}
          </div>
          {truncated && (
            <Alert tone="warning" className="mb-2">
              O filtro encontrou {matched} portais; a lista mostra os {selected.length} mais
              recentes (máximo de {BROADCAST_TENANTS_MAX} por campanha). Refine o filtro para
              alcançar os demais.
            </Alert>
          )}
          {selected.length === 0 ? (
            <p className="rounded-lg border border-dashed border-zinc-300 px-3 py-4 text-sm text-zinc-500">
              Nenhum portal escolhido. Aplique um filtro ou adicione portais à mão.
            </p>
          ) : (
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
                  {selected.map((row) => (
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
                          onClick={() => remove(row.id)}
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
          )}
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {!canSend ? (
          <span className="text-sm text-zinc-500">Só administradores disparam campanhas.</span>
        ) : (
          problem && <span className="text-sm text-zinc-500">{problem}</span>
        )}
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
