'use client';

import type { AgentChannelState } from '@gptmaker/contracts';
import { useEffect, useState } from 'react';
import { Alert, buttonClass, Spinner } from '@/components/ui';
import { useT } from '@/i18n';
import { getChannelState } from '@/lib/agent-channel';
import { useAppSession } from '../../session-provider';
import { useAgent } from './agent-context';
import { ChannelDialog } from './channel-dialog';

const UNAVAILABLE: AgentChannelState = { status: 'unavailable', reason: 'BITRIX_UNAVAILABLE' };

/**
 * Faixa "Canal de atendimento" no topo do agente, em todas as abas (spec agent-channel-activation):
 * mostra se o agente já atende num canal aberto do Bitrix24 e leva a colocá-lo para atender. É a
 * primeira coisa que o cliente vê depois de criar o agente.
 */
export function ChannelBar() {
  const { session, api } = useAppSession();
  const { agent } = useAgent();
  const t = useT('agentChannel');
  const [state, setState] = useState<AgentChannelState | null>(null);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Muda para consultar o Bitrix de novo ("Tentar de novo").
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getChannelState(api, agent.id)
      .then((result) => !cancelled && setState(result))
      .catch(() => !cancelled && setState(UNAVAILABLE));
    return () => {
      cancelled = true;
    };
  }, [api, agent.id, reload]);

  const canManage = session.canManage;
  const active = agent.status === 'ACTIVE';

  function retry() {
    setState(null);
    setReload((n) => n + 1);
  }

  if (!state) {
    return (
      <p
        className="mb-6 flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-600"
        role="status"
      >
        <Spinner className="size-4" />
        {t('bar.loading')}
      </p>
    );
  }

  const attending = state.status === 'attending' ? state.channels : [];
  const tone =
    state.status === 'attending'
      ? 'border-emerald-200 bg-emerald-50'
      : state.status === 'none'
        ? 'border-amber-200 bg-amber-50'
        : 'border-zinc-200 bg-zinc-50';

  return (
    <section aria-label={t('bar.title')} className="mb-6">
      {notice && (
        <Alert tone="success" className="mb-3">
          {notice}
        </Alert>
      )}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${tone}`}
      >
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-zinc-900">
            {state.status === 'attending'
              ? attending.length === 1
                ? t('bar.attending', { name: attending[0]!.name })
                : t('bar.attendingMany', { count: attending.length })
              : state.status === 'none'
                ? t('bar.none')
                : t(`bar.unavailable.${state.reason}`)}
          </p>
          {state.status === 'none' && (
            <p className="mt-0.5 text-sm text-zinc-600">
              {!canManage
                ? t('bar.noneReadOnly')
                : active
                  ? t('bar.noneHint')
                  : t('bar.inactiveHint')}
            </p>
          )}
        </div>
        {state.status === 'unavailable' && state.reason !== 'NO_PERMISSION' && (
          <button type="button" onClick={retry} className={buttonClass('secondary', 'sm')}>
            {t('bar.retry')}
          </button>
        )}
        {state.status === 'none' && canManage && active && (
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              setOpen(true);
            }}
            className={buttonClass('primary')}
          >
            {t('bar.attach')}
          </button>
        )}
        {state.status === 'attending' && canManage && (
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              setOpen(true);
            }}
            className={buttonClass('secondary', 'sm')}
          >
            {t('bar.manage')}
          </button>
        )}
      </div>
      {open && (
        <ChannelDialog
          agent={{ id: agent.id, name: agent.name }}
          channels={attending}
          onClose={() => setOpen(false)}
          onChanged={(next, message) => {
            setState(next);
            setNotice(message);
            setOpen(false);
          }}
        />
      )}
    </section>
  );
}
