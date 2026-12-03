'use client';

import type { BroadcastDetail, BroadcastTenantStatus, BroadcastView } from '@gptmaker/contracts';
import { useCallback, useEffect, useState } from 'react';
import { BellIcon } from '@/components/icons';
import { Modal } from '@/components/modal';
import { Alert, Badge, buttonClass, Card, EmptyState, Loading, Spinner } from '@/components/ui';
import { broadcastsApi, describeFilter } from '@/lib/broadcasts';
import { ApiRequestError } from '@/lib/platform-session';
import { useAdmin } from '../admin-provider';
import { dateTime } from '../tenants/shared';

function failure(e: unknown, fallback: string): string {
  return e instanceof ApiRequestError && !e.code.startsWith('HTTP_') ? e.message : fallback;
}

const STATUS: Record<
  BroadcastTenantStatus['status'],
  { label: string; tone: 'green' | 'amber' | 'red' }
> = {
  SENT: { label: 'Enviado', tone: 'green' },
  PENDING: { label: 'Pendente', tone: 'amber' },
  FAILED: { label: 'Falhou', tone: 'red' },
};

function audienceText(broadcast: BroadcastView): string {
  const criteria = describeFilter(broadcast.audienceFilter);
  // O operador pode ter ajustado a lista depois do filtro: o que vale é a lista enviada.
  return criteria.length > 0
    ? `Filtro inicial: ${criteria.join(' · ')}`
    : 'Portais escolhidos à mão';
}

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const { api } = useAdmin();
  const [detail, setDetail] = useState<BroadcastDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    broadcastsApi
      .detail(api, id)
      .then((value) => !cancelled && setDetail(value))
      .catch((e: unknown) => !cancelled && setError(failure(e, 'Não foi possível carregar.')));
    return () => {
      cancelled = true;
    };
  }, [api, id]);

  return (
    <Modal
      title={detail?.title ?? 'Campanha'}
      description={detail ? `${dateTime(detail.createdAt)} · ${audienceText(detail)}` : undefined}
      size="lg"
      onRequestClose={onClose}
      footer={
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className={buttonClass('secondary')}>
            Fechar
          </button>
        </div>
      }
    >
      {error && <Alert tone="error">{error}</Alert>}
      {!detail && !error && <Loading />}
      {detail && (
        <div className="space-y-4">
          <div>
            <p className="mb-1 text-xs font-medium text-zinc-500">Texto em português</p>
            <p className="whitespace-pre-wrap rounded-lg bg-zinc-50 p-3 text-sm text-zinc-800">
              {detail.messages['pt-BR']}
            </p>
          </div>
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-zinc-500">
              <tr>
                <th className="py-2 pr-3 font-medium">Portal</th>
                <th className="py-2 pr-3 font-medium">Situação</th>
                <th className="py-2 pr-3 font-medium">Tentativas</th>
                <th className="py-2 font-medium">Enviado em / motivo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {detail.tenants.map((row) => (
                <tr key={row.tenantId}>
                  <td className="py-2 pr-3 text-zinc-800">
                    {row.domain} <span className="text-zinc-400">· {row.tenantCode}</span>
                  </td>
                  <td className="py-2 pr-3">
                    <Badge tone={STATUS[row.status].tone}>{STATUS[row.status].label}</Badge>
                  </td>
                  <td className="py-2 pr-3 tabular-nums text-zinc-600">{row.attempts}</td>
                  <td className="py-2 text-zinc-600">
                    {row.status === 'SENT' ? dateTime(row.sentAt) : (row.lastError ?? '—')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

/** Campanhas enviadas, com os totais por situação e o detalhe por portal. */
export function BroadcastHistory() {
  const { api } = useAdmin();
  const [items, setItems] = useState<BroadcastView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await broadcastsApi.list(api));
      setError(null);
    } catch (e) {
      setError(failure(e, 'Não foi possível carregar as campanhas.'));
    }
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    broadcastsApi
      .list(api)
      .then((value) => !cancelled && setItems(value))
      .catch(
        (e: unknown) =>
          !cancelled && setError(failure(e, 'Não foi possível carregar as campanhas.')),
      );
    return () => {
      cancelled = true;
    };
  }, [api]);

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-500">
          Campanhas grandes levam alguns minutos para sair: enquanto isso, parte dos portais fica
          como pendente.
        </p>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={refreshing}
          className={buttonClass('secondary', 'sm')}
        >
          {refreshing && <Spinner className="size-4" />}
          Atualizar
        </button>
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      {!items && !error && <Loading />}
      {items && items.length === 0 && (
        <EmptyState
          icon={<BellIcon className="size-6" />}
          title="Nenhuma campanha enviada"
          description="As campanhas aparecem aqui."
        />
      )}
      {items && items.length > 0 && (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-xs text-zinc-500">
              <tr>
                <th className="px-4 py-3 font-medium">Campanha</th>
                <th className="px-4 py-3 font-medium">Enviada por</th>
                <th className="px-4 py-3 font-medium">Público</th>
                <th className="px-4 py-3 text-right font-medium">Portais</th>
                <th className="px-4 py-3 font-medium">Situação</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="px-4 py-3">
                    <p className="font-medium text-zinc-900">{item.title}</p>
                    <p className="text-xs text-zinc-500">{dateTime(item.createdAt)}</p>
                  </td>
                  <td className="px-4 py-3 text-zinc-700">{item.createdByName ?? '—'}</td>
                  <td className="px-4 py-3 text-xs text-zinc-600">{audienceText(item)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-zinc-700">
                    {item.tenantCount}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      <Badge tone="green">{item.totals.sent} enviados</Badge>
                      {item.totals.pending > 0 && (
                        <Badge tone="amber">{item.totals.pending} pendentes</Badge>
                      )}
                      {item.totals.failed > 0 && (
                        <Badge tone="red">{item.totals.failed} falhas</Badge>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setOpen(item.id)}
                      aria-label={`Ver detalhe de ${item.title}`}
                      className={buttonClass('ghost', 'sm')}
                    >
                      Detalhe
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {open && <Detail id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
