'use client';

import type { AgentView } from '@gptmaker/contracts';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { use, useEffect, useMemo, useState } from 'react';
import { ChatIcon } from '@/components/icons';
import { Alert, Avatar, Badge, buttonClass, Loading, PageHeader } from '@/components/ui';
import { useErrorMessage, useFormat, useT } from '@/i18n';
import { GAPS_CHANGED_EVENT, gapsClient } from '@/lib/agent-gaps';
import { agentStatus, agentTypeLabel, errorMessage } from '@/lib/agents';
import { useAppSession } from '../../session-provider';
import { AgentContext } from './agent-context';
import { ChannelBar } from './channel-bar';
import { TestChatModal } from './test-chat-modal';
import { ToolsWarning } from './tools-warning';

/** Cabeçalho e abas do agente; as páginas recebem o agente já carregado pelo contexto. */
export default function AgentLayout({ params, children }: LayoutProps<'/app/agents/[id]'>) {
  const { id } = use(params);
  const { api, session } = useAppSession();
  const pathname = usePathname();
  const t = useT('agentDetail');
  const format = useFormat();
  const translateError = useErrorMessage('agentDetail');
  const [agent, setAgent] = useState<AgentView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [pendingGaps, setPendingGaps] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api<AgentView>(`/app/agents/${encodeURIComponent(id)}`)
      .then((row) => !cancelled && setAgent(row))
      .catch(
        (e: unknown) =>
          !cancelled && setError(errorMessage(e, t('layout.loadError'), translateError)),
      );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- o idioma não refaz a leitura
  }, [api, id]);

  // Contador da aba Lacunas: recontado a cada troca de aba, pois ignorar/resolver muda o número.
  const isInternal = agent?.engine === 'internal';
  useEffect(() => {
    if (!isInternal) return;
    let cancelled = false;
    const recount = () =>
      gapsClient(api, id)
        .list({ state: 'PENDENTE', limit: 1 })
        .then((view) => !cancelled && setPendingGaps(view.pendingCount))
        .catch(() => undefined);
    void recount();
    window.addEventListener(GAPS_CHANGED_EVENT, recount);
    return () => {
      cancelled = true;
      window.removeEventListener(GAPS_CHANGED_EVENT, recount);
    };
  }, [api, id, isInternal, pathname]);

  const context = useMemo(() => (agent ? { agent, setAgent } : null), [agent]);

  if (error) {
    return (
      <>
        <PageHeader title={t('layout.agent')} back={{ href: '/app', label: t('layout.agents') }} />
        <Alert tone="error">{error}</Alert>
      </>
    );
  }
  if (!context) return <Loading />;

  const base = `/app/agents/${agent!.id}`;
  const tabs = [
    {
      href: `${base}/function`,
      label: t('layout.tabs.function'),
      active: pathname.startsWith(`${base}/function`),
    },
    { href: base, label: t('layout.tabs.settings'), active: pathname === base },
    {
      href: `${base}/trainings`,
      label: t('layout.tabs.trainings'),
      active: pathname.startsWith(`${base}/trainings`),
    },
    {
      href: `${base}/intentions`,
      label: t('layout.tabs.intentions'),
      active: pathname.startsWith(`${base}/intentions`),
    },
    {
      href: `${base}/triggers`,
      label: t('layout.tabs.triggers'),
      active: pathname.startsWith(`${base}/triggers`),
    },
    {
      href: `${base}/resultados`,
      label: t('layout.tabs.results'),
      active: pathname.startsWith(`${base}/resultados`),
    },
    // Conversas só existem no motor interno; no GPTMaker ficam no próprio GPTMaker.
    ...(agent!.engine === 'internal'
      ? [
          {
            href: `${base}/chats`,
            label: t('layout.tabs.chats'),
            active: pathname.startsWith(`${base}/chats`),
          },
          {
            href: `${base}/lacunas`,
            label: t('layout.tabs.gaps'),
            active: pathname.startsWith(`${base}/lacunas`),
            count: pendingGaps,
          },
        ]
      : []),
  ];
  const status = agentStatus(agent!, t);
  const canTest = session.canManage && agent!.status === 'ACTIVE';

  return (
    <AgentContext.Provider value={context}>
      <PageHeader
        back={{ href: '/app', label: t('layout.agents') }}
        title={
          <span className="flex items-center gap-3">
            <Avatar name={agent!.name} src={agent!.avatarUrl} />
            {agent!.name}
          </span>
        }
        aside={
          <>
            <Badge tone={status.tone}>{status.label}</Badge>
            {canTest && (
              <button
                type="button"
                onClick={() => setTesting(true)}
                className={buttonClass('secondary', 'sm')}
              >
                <ChatIcon className="size-4" />
                {t('layout.test')}
              </button>
            )}
          </>
        }
        description={t('layout.description', {
          type: agentTypeLabel(agent!.type, t),
          date: format.dateTime(new Date(agent!.createdAt), { dateStyle: 'short' }),
        })}
      />
      <nav
        className="-mt-2 mb-6 flex gap-6 border-b border-zinc-200"
        aria-label={t('layout.sections')}
      >
        {tabs.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={tab.active ? 'page' : undefined}
            className={`-mb-px border-b-2 pb-3 text-sm font-medium transition-colors ${
              tab.active
                ? 'border-brand-600 text-brand-700'
                : 'border-transparent text-zinc-500 hover:border-zinc-300 hover:text-zinc-800'
            }`}
          >
            {tab.label}
            {'count' in tab && (tab.count ?? 0) > 0 && (
              <span className="ml-2 rounded-full bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">
                {tab.count}
              </span>
            )}
          </Link>
        ))}
      </nav>
      {agent!.status === 'OUT_OF_SYNC' && (
        <Alert tone="warning" className="mb-6">
          {t('layout.outOfSync')}
        </Alert>
      )}
      <ToolsWarning warning={agent!.toolsWarning} />
      <ChannelBar />
      {children}
      {testing && canTest && <TestChatModal onClose={() => setTesting(false)} />}
    </AgentContext.Provider>
  );
}
