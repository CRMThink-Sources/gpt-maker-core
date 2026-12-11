'use client';

import {
  createInternalModelSchema,
  type OpenRouterCatalogItem,
  type OpenRouterCatalogView,
} from '@gptmaker/contracts';
import { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/components/modal';
import { Alert, Badge, buttonClass, Loading, Spinner } from '@/components/ui';
import {
  breakdownLines,
  CAPABILITIES_UNKNOWN_LABEL,
  capabilityBadges,
  catalogItemState,
  filterCatalog,
  formatContext,
  formatPricePerMillion,
} from '@/lib/admin-models';
import { Field, inputClass } from '../../app/agents/agent-fields';
import { useAdmin } from '../admin-provider';
import { dateTime, message } from './shared';

/** Quantos modelos a lista mostra de uma vez; o resto aparece refinando a busca. */
const PAGE = 50;

/**
 * Cadastro de modelo interno (spec openrouter-models): o operador escolhe numa lista do OpenRouter
 * com o preço por token, vê a conta aberta da sugestão de créditos e confirma ou ajusta o valor
 * fixo por resposta. O preço gravado vem do servidor, não desta tela.
 */
export function InternalModelForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const { api } = useAdmin();
  const [catalog, setCatalog] = useState<OpenRouterCatalogView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [onlyTools, setOnlyTools] = useState(false);
  const [selected, setSelected] = useState<OpenRouterCatalogItem | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [description, setDescription] = useState('');
  const [cost, setCost] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<OpenRouterCatalogView>('/admin/models/openrouter/catalog')
      .then((view) => !cancelled && setCatalog(view))
      .catch(
        (e: unknown) =>
          !cancelled &&
          setLoadError(message(e, 'Não foi possível carregar o catálogo do OpenRouter.')),
      );
    return () => {
      cancelled = true;
    };
  }, [api]);

  const matches = useMemo(
    () => filterCatalog(catalog?.items ?? [], query, { onlyTools }),
    [catalog, query, onlyTools],
  );

  function choose(item: OpenRouterCatalogItem) {
    setSelected(item);
    setDisplayName(item.name);
    setCost(item.suggestion?.credits ?? null);
    setError(null);
  }

  async function save() {
    if (!selected) return;
    setError(null);
    const parsed = createInternalModelSchema.safeParse({
      openrouterModelId: selected.id,
      displayName,
      description: description.trim() ? description : null,
      creditsPerResponse: cost,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Dados inválidos.');
      return;
    }
    setBusy(true);
    try {
      await api('/admin/models/internal', { method: 'POST', body: JSON.stringify(parsed.data) });
      onSaved();
    } catch (e) {
      setError(message(e, 'Não foi possível salvar.'));
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Novo modelo interno (OpenRouter)"
      description="O preço por token vem do OpenRouter e fica gravado no cadastro. Os créditos por resposta são fixos: use a sugestão ou ajuste."
      onRequestClose={() => !busy && onClose()}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className={buttonClass('secondary')}
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy || !selected}
            className={buttonClass()}
          >
            {busy && <Spinner className="size-4" />}
            Cadastrar
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {loadError && <Alert tone="error">{loadError}</Alert>}
        {!catalog && !loadError && <Loading />}
        {catalog?.stale && (
          <Alert tone="warning">
            O OpenRouter não respondeu. Esta é a última lista obtida, de{' '}
            {dateTime(catalog.fetchedAt)}, e pode estar desatualizada.
          </Alert>
        )}

        {catalog && (
          <div>
            <label htmlFor="openrouter-search" className="text-sm font-medium text-zinc-800">
              Buscar modelo
            </label>
            <input
              id="openrouter-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Nome ou id, ex.: gpt-4.1 mini"
              className={inputClass}
            />
            <label className="mt-2 flex items-center gap-2 text-sm text-zinc-700">
              <input
                type="checkbox"
                checked={onlyTools}
                onChange={(e) => setOnlyTools(e.target.checked)}
              />
              Só modelos com ferramentas
            </label>
            {matches.length === 0 ? (
              <p className="mt-3 text-sm text-zinc-500">Nenhum modelo encontrado.</p>
            ) : (
              <ul className="mt-3 max-h-64 divide-y divide-zinc-100 overflow-y-auto rounded-lg border border-zinc-200">
                {matches.slice(0, PAGE).map((item) => {
                  const state = catalogItemState(item);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        disabled={state !== 'ready'}
                        aria-pressed={selected?.id === item.id}
                        onClick={() => choose(item)}
                        className="block w-full px-3 py-2 text-left text-sm hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-60 aria-pressed:bg-brand-50"
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-zinc-900">{item.name}</span>
                          {state === 'registered' && <Badge tone="zinc">Já cadastrado</Badge>}
                          {state === 'unavailable' && <Badge tone="amber">Sem preço válido</Badge>}
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          {capabilityBadges(item.capabilities).map((badge) => (
                            <Badge key={badge.key} tone={badge.tone}>
                              {badge.label}
                            </Badge>
                          ))}
                          {!item.capabilities && (
                            <span className="text-xs text-zinc-400">
                              {CAPABILITIES_UNKNOWN_LABEL}
                            </span>
                          )}
                        </span>
                        <code className="text-xs text-zinc-400">{item.id}</code>
                        <span className="mt-0.5 block text-xs text-zinc-500">
                          Entrada {formatPricePerMillion(item.pricePromptUsd)} · Saída{' '}
                          {formatPricePerMillion(item.priceCompletionUsd)} por 1M de tokens ·
                          Contexto {formatContext(item.contextLength)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {matches.length > PAGE && (
              <p className="mt-2 text-xs text-zinc-500">
                Mostrando {PAGE} de {matches.length}. Refine a busca para ver os demais.
              </p>
            )}
          </div>
        )}

        {selected && (
          <div className="space-y-4 border-t border-zinc-100 pt-4">
            {selected.suggestion && (
              <div>
                <p className="text-sm font-medium text-zinc-800">Conta da sugestão</p>
                <dl className="mt-2 divide-y divide-zinc-100 rounded-lg border border-zinc-200 text-sm">
                  {breakdownLines(selected.suggestion).map((line) => (
                    <div
                      key={line.label}
                      className="flex flex-wrap justify-between gap-x-4 px-3 py-1.5"
                    >
                      <dt className="text-zinc-500">{line.label}</dt>
                      <dd className="text-right tabular-nums text-zinc-900">{line.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
            <Field label="Nome">
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label="Descrição (opcional)">
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className={inputClass}
              />
            </Field>
            <Field
              label="Créditos por resposta"
              hint={
                selected.suggestion
                  ? `Sugestão: ${selected.suggestion.credits}. Você pode usar outro valor inteiro.`
                  : undefined
              }
            >
              <input
                type="number"
                min={1}
                value={cost ?? ''}
                onChange={(e) => setCost(e.target.value === '' ? null : Number(e.target.value))}
                className={inputClass}
              />
            </Field>
          </div>
        )}
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
