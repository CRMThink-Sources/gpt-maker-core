'use client';

import type {
  AgentChannelRef,
  AgentChannelState,
  ChannelCurrentBot,
  ChannelOption,
} from '@gptmaker/contracts';
import { useEffect, useState } from 'react';
import { Modal } from '@/components/modal';
import { Alert, buttonClass, Spinner } from '@/components/ui';
import { useErrorMessage, useT } from '@/i18n';
import {
  attachChannel,
  detachChannel,
  getChannelOptions,
  needsReplace,
  otherBotOf,
  showsManualPath,
} from '@/lib/agent-channel';
import { errorMessage } from '@/lib/agents';
import { useAppSession } from '../../session-provider';

type View = 'manage' | 'pick' | 'confirm' | 'detach';

/**
 * Colocar o agente para atender num canal aberto do Bitrix24 sem sair do app (spec
 * agent-channel-activation): escolher o canal, confirmar o efeito e, se já atende, gerenciar ou
 * desligar. O resultado vem sempre do Bitrix (a API relê o canal depois de alterar).
 */
export function ChannelDialog({
  agent,
  channels,
  onClose,
  onChanged,
}: {
  agent: { id: string; name: string };
  /** Canais em que o agente atende agora (vazio: começa na escolha). */
  channels: AgentChannelRef[];
  onClose: () => void;
  onChanged: (state: AgentChannelState, message: string) => void;
}) {
  const { api } = useAppSession();
  const t = useT('agentChannel');
  const tc = useT('common');
  const translateError = useErrorMessage('agentChannel');
  const [view, setView] = useState<View>(channels.length ? 'manage' : 'pick');
  const [options, setOptions] = useState<ChannelOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Muda para refazer a busca dos canais (atualizar lista, canal mudou no Bitrix).
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<ChannelOption | null>(null);
  const [leaving, setLeaving] = useState<AgentChannelRef | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState(false);

  useEffect(() => {
    if (view !== 'pick') return;
    let cancelled = false;
    getChannelOptions(api, agent.id)
      .then((result) => {
        if (cancelled) return;
        setOptions(result.channels);
        setLoadError(null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(errorMessage(e, t('dialog.loadError'), translateError));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- o idioma não refaz a busca
  }, [api, agent.id, view, reload]);

  function refresh() {
    setOptions(null);
    setLoadError(null);
    setReload((n) => n + 1);
  }

  function fail(e: unknown, fallback: string) {
    setError(errorMessage(e, fallback, translateError));
    setManual(showsManualPath(e));
  }

  async function attach() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    setManual(false);
    try {
      const state = await attachChannel(
        api,
        agent.id,
        selected.id,
        needsReplace(selected.currentBot),
      );
      onChanged(state, t('dialog.attachedOk', { agent: agent.name, channel: selected.name }));
    } catch (e) {
      fail(e, t('dialog.attachError'));
      if (otherBotOf(e)) {
        // Alguém trocou o bot do canal desde a lista: volta à escolha já atualizada.
        setSelected(null);
        setView('pick');
        refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function detach() {
    if (!leaving) return;
    setBusy(true);
    setError(null);
    setManual(false);
    try {
      const state = await detachChannel(api, agent.id, leaving.id);
      onChanged(state, t('dialog.detachedOk', { agent: agent.name, channel: leaving.name }));
    } catch (e) {
      fail(e, t('dialog.detachError'));
    } finally {
      setBusy(false);
    }
  }

  const title =
    view === 'manage'
      ? t('dialog.manageTitle', { agent: agent.name })
      : view === 'detach'
        ? t('dialog.detachTitle', { channel: leaving?.name ?? '' })
        : t('dialog.title', { agent: agent.name });
  const step = view === 'confirm' ? t('dialog.stepConfirm') : t('dialog.stepPick');

  const footer =
    view === 'manage' ? (
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className={buttonClass('secondary')}>
          {t('dialog.close')}
        </button>
        <button type="button" onClick={() => setView('pick')} className={buttonClass('primary')}>
          {t('dialog.addAnother')}
        </button>
      </div>
    ) : view === 'pick' ? (
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={channels.length ? () => setView('manage') : onClose}
          className={buttonClass('secondary')}
        >
          {channels.length ? t('dialog.back') : tc('cancel')}
        </button>
        <button
          type="button"
          disabled={!selected}
          onClick={() => {
            setError(null);
            setView('confirm');
          }}
          className={buttonClass('primary')}
        >
          {t('dialog.continue')}
        </button>
      </div>
    ) : view === 'confirm' ? (
      <div className="flex justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setError(null);
            setView('pick');
          }}
          className={buttonClass('secondary')}
        >
          {t('dialog.back')}
        </button>
        <button type="button" disabled={busy} onClick={attach} className={buttonClass('primary')}>
          {busy ? t('dialog.submitting') : t('dialog.submit')}
        </button>
      </div>
    ) : (
      <div className="flex justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setError(null);
            setView('manage');
          }}
          className={buttonClass('secondary')}
        >
          {tc('cancel')}
        </button>
        <button type="button" disabled={busy} onClick={detach} className={buttonClass('danger')}>
          {busy ? t('dialog.detaching') : t('dialog.detachSubmit')}
        </button>
      </div>
    );

  return (
    <Modal
      title={title}
      description={view === 'pick' || view === 'confirm' ? step : undefined}
      footer={footer}
      onRequestClose={() => !busy && onClose()}
    >
      {error && (
        <Alert tone="error" className="mb-4">
          <p>{error}</p>
          {manual && <p className="mt-1">{t('dialog.manualPath', { agent: agent.name })}</p>}
        </Alert>
      )}

      {view === 'manage' && (
        <div>
          <h3 className="text-sm font-semibold text-zinc-900">{t('dialog.attendingNow')}</h3>
          <ul className="mt-2 divide-y divide-zinc-100 rounded-xl border border-zinc-200">
            {channels.map((channel) => (
              <li key={channel.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="truncate text-sm font-medium text-zinc-900">{channel.name}</span>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setLeaving(channel);
                    setView('detach');
                  }}
                  className={buttonClass('ghost-danger', 'sm')}
                  aria-label={`${t('dialog.detach')}: ${channel.name}`}
                >
                  {t('dialog.detach')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {view === 'pick' && (
        <PickStep
          options={options}
          loadError={loadError}
          selected={selected}
          onSelect={setSelected}
          onRefresh={refresh}
          label={t('dialog.channelsList')}
        />
      )}

      {view === 'confirm' && selected && (
        <div className="space-y-3 text-sm text-zinc-700">
          <p>{t('dialog.confirmSummary', { channel: selected.name, agent: agent.name })}</p>
          <ReplaceWarning current={selected.currentBot} />
        </div>
      )}

      {view === 'detach' && <p className="text-sm text-zinc-700">{t('dialog.detachBody')}</p>}
    </Modal>
  );
}

function ReplaceWarning({ current }: { current: ChannelCurrentBot }) {
  const t = useT('agentChannel');
  if (current.kind === 'otherAgent') {
    return (
      <Alert tone="warning">{t('dialog.replaceOtherAgent', { name: current.agentName })}</Alert>
    );
  }
  if (current.kind === 'external') {
    return <Alert tone="warning">{t('dialog.replaceExternal')}</Alert>;
  }
  return null;
}

function PickStep({
  options,
  loadError,
  selected,
  onSelect,
  onRefresh,
  label,
}: {
  options: ChannelOption[] | null;
  loadError: string | null;
  selected: ChannelOption | null;
  onSelect: (option: ChannelOption) => void;
  onRefresh: () => void;
  label: string;
}) {
  const t = useT('agentChannel');
  if (loadError) {
    return (
      <Alert tone="error">
        <p>{loadError}</p>
        <button
          type="button"
          onClick={onRefresh}
          className={`${buttonClass('secondary', 'sm')} mt-2`}
        >
          {t('bar.retry')}
        </button>
      </Alert>
    );
  }
  if (!options) {
    return (
      <p className="flex items-center gap-2 text-sm text-zinc-600" role="status">
        <Spinner className="size-4" />
        {t('dialog.loading')}
      </p>
    );
  }
  if (!options.length) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-300 p-6 text-center">
        <p className="text-sm font-semibold text-zinc-900">{t('dialog.empty.title')}</p>
        <p className="mt-1 text-sm text-zinc-500">{t('dialog.empty.body')}</p>
        <button type="button" onClick={onRefresh} className={`${buttonClass('secondary')} mt-4`}>
          {t('dialog.empty.refresh')}
        </button>
      </div>
    );
  }
  return (
    <div>
      <p className="mb-3 text-sm text-zinc-600">{t('dialog.pickIntro')}</p>
      <div role="radiogroup" aria-label={label} className="space-y-2">
        {options.map((option) => {
          const checked = selected?.id === option.id;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={checked}
              disabled={!option.active}
              onClick={() => onSelect(option)}
              className={`flex w-full items-start justify-between gap-3 rounded-xl border p-3.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                checked
                  ? 'border-brand-500 bg-brand-50/50 ring-1 ring-brand-500'
                  : 'border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50'
              }`}
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-zinc-900">
                  {option.name}
                </span>
                <span className="mt-0.5 block text-xs text-zinc-500">
                  {currentLabel(option.currentBot, t)}
                  {!option.active && ` · ${t('dialog.inactiveHint')}`}
                </span>
              </span>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                  option.active ? 'bg-emerald-50 text-emerald-700' : 'bg-zinc-100 text-zinc-600'
                }`}
              >
                {option.active ? t('dialog.active') : t('dialog.inactive')}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function currentLabel(current: ChannelCurrentBot, t: ReturnType<typeof useT>): string {
  switch (current.kind) {
    case 'none':
      return t('dialog.current.none');
    case 'this':
      return t('dialog.current.this');
    case 'otherAgent':
      return t('dialog.current.otherAgent', { name: current.agentName });
    case 'external':
      return t('dialog.current.external');
  }
}
