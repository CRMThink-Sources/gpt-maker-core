'use client';

import type { AdminModelView, AdminTenantRow, ModelTenantAccessView } from '@gptmaker/contracts';
import { useEffect, useState } from 'react';
import { Modal } from '@/components/modal';
import { Alert, buttonClass, Loading, Spinner } from '@/components/ui';
import { inputClass } from '../../app/agents/agent-fields';
import { useAdmin } from '../admin-provider';
import { message } from './shared';

type Tenant = { id: string; name: string };

/** Quantos resultados da busca de portais aparecem de uma vez. */
const RESULTS = 8;

/**
 * Liberação por portal de um modelo interno (spec openrouter-models). Com a restrição ligada só os
 * portais da lista acessam o modelo; desligada, vale só a regra de planos e a lista fica guardada.
 * Quem só consulta (SUPPORT) vê a lista sem poder alterar.
 */
export function TenantAccessDialog({
  model,
  canEdit,
  onClose,
  onSaved,
}: {
  model: AdminModelView;
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { api } = useAdmin();
  const [loaded, setLoaded] = useState(false);
  const [restrict, setRestrict] = useState(false);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AdminTenantRow[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<ModelTenantAccessView>(`/admin/models/${model.id}/tenants`)
      .then((view) => {
        if (cancelled) return;
        setRestrict(view.restrictToTenants);
        setTenants(view.tenants);
        setLoaded(true);
      })
      .catch(
        (e: unknown) => !cancelled && setError(message(e, 'Não foi possível carregar os portais.')),
      );
    return () => {
      cancelled = true;
    };
  }, [api, model.id]);

  async function search() {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setError(null);
    try {
      setResults(await api<AdminTenantRow[]>(`/admin/tenants?${new URLSearchParams({ q })}`));
    } catch (e) {
      setError(message(e, 'Não foi possível buscar portais.'));
    } finally {
      setSearching(false);
    }
  }

  const add = (row: AdminTenantRow) =>
    setTenants((current) =>
      current.some((t) => t.id === row.id)
        ? current
        : [...current, { id: row.id, name: row.domain }],
    );
  const remove = (id: string) => setTenants((current) => current.filter((t) => t.id !== id));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/admin/models/${model.id}/tenants`, {
        method: 'PUT',
        body: JSON.stringify({ restrictToTenants: restrict, tenantIds: tenants.map((t) => t.id) }),
      });
      onSaved();
    } catch (e) {
      setError(message(e, 'Não foi possível salvar.'));
      setBusy(false);
    }
  }

  const selectable = results.filter((row) => !tenants.some((t) => t.id === row.id));

  return (
    <Modal
      title={`Portais com acesso: ${model.displayName}`}
      description="Escolha quais portais podem usar este modelo enquanto ele estiver em validação."
      onRequestClose={() => !busy && onClose()}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className={buttonClass('secondary')}
          >
            {canEdit ? 'Cancelar' : 'Fechar'}
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy || !loaded}
              className={buttonClass()}
            >
              {busy && <Spinner className="size-4" />}
              Salvar
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        {!loaded && !error && <Loading />}
        {loaded && (
          <>
            {!canEdit && (
              <p className="text-xs text-zinc-500">Somente administradores alteram esta lista.</p>
            )}
            <label className="flex items-start gap-2 text-sm text-zinc-800">
              <input
                type="checkbox"
                checked={restrict}
                disabled={!canEdit}
                onChange={(e) => setRestrict(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Restringir aos portais da lista
                <span className="mt-0.5 block text-xs text-zinc-500">
                  {restrict
                    ? 'Só os portais da lista acessam o modelo (além de o plano precisar permitir).'
                    : 'Sem restrição: o acesso segue só a regra de planos. A lista abaixo fica guardada.'}
                </span>
              </span>
            </label>

            <div>
              <p className="text-sm font-medium text-zinc-800">
                Portais da lista ({tenants.length})
              </p>
              {tenants.length === 0 ? (
                <p className="mt-2 text-sm text-zinc-500">Nenhum portal na lista.</p>
              ) : (
                <ul className="mt-2 divide-y divide-zinc-100 rounded-lg border border-zinc-200 text-sm">
                  {tenants.map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                      <span className="text-zinc-900">{t.name}</span>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => remove(t.id)}
                          aria-label={`Remover ${t.name}`}
                          className={buttonClass('ghost-danger', 'sm')}
                        >
                          Remover
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {canEdit && (
              <div>
                <label htmlFor="tenant-search" className="text-sm font-medium text-zinc-800">
                  Buscar portal
                </label>
                <div className="flex gap-2">
                  <input
                    id="tenant-search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void search()}
                    placeholder="Domínio ou código do portal"
                    className={inputClass}
                  />
                  <button
                    type="button"
                    onClick={() => void search()}
                    disabled={searching || !query.trim()}
                    className={`${buttonClass('secondary')} mt-1.5 shrink-0`}
                  >
                    {searching && <Spinner className="size-4" />}
                    Buscar
                  </button>
                </div>
                {selectable.length > 0 && (
                  <ul className="mt-2 divide-y divide-zinc-100 rounded-lg border border-zinc-200 text-sm">
                    {selectable.slice(0, RESULTS).map((row) => (
                      <li
                        key={row.id}
                        className="flex items-center justify-between gap-2 px-3 py-1.5"
                      >
                        <span className="text-zinc-900">{row.domain}</span>
                        <button
                          type="button"
                          onClick={() => add(row)}
                          aria-label={`Adicionar ${row.domain}`}
                          className={buttonClass('ghost', 'sm')}
                        >
                          Adicionar
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {selectable.length > RESULTS && (
                  <p className="mt-2 text-xs text-zinc-500">
                    Mostrando {RESULTS} de {selectable.length}. Refine a busca.
                  </p>
                )}
              </div>
            )}
          </>
        )}
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
