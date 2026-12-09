'use client';

import type { AdminAgentView } from '@gptmaker/contracts';
import { useParams } from 'next/navigation';
import { type KeyboardEvent, useEffect, useState } from 'react';
import { Alert, Badge, Loading, PageHeader } from '@/components/ui';
import { AGENT_STATUS_LABELS } from '@/lib/admin-agent';
import { ApiRequestError } from '@/lib/platform-session';
import { useAdmin } from '../../../../admin-provider';
import { AgentEngine } from '../../../../agent-engine';
import { ConfigTab, ContentTab } from './agent-tabs';
import { ChatsTab } from './chats-tab';
import { ToolCallsTab } from './tool-calls-tab';
import { UsageTab } from './usage-tab';

const ALL_TABS = [
  { id: 'config', label: 'Configuração' },
  { id: 'content', label: 'Conteúdo treinado' },
  { id: 'usage', label: 'Uso e custo' },
  { id: 'tools', label: 'Chamadas de ferramenta' },
  { id: 'chats', label: 'Conversas' },
] as const;
type TabId = (typeof ALL_TABS)[number]['id'];

/**
 * Visão do agente de um portal (spec agent-admin-view): somente leitura. Abrir a página grava
 * `agent.view` na auditoria; se o registro falhar, o servidor não entrega o conteúdo.
 */
export default function AdminAgentPage() {
  const { id, agentId } = useParams<{ id: string; agentId: string }>();
  const { api } = useAdmin();
  const [agent, setAgent] = useState<AdminAgentView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>('config');

  useEffect(() => {
    let cancelled = false;
    api<AdminAgentView>(`/admin/tenants/${id}/agents/${agentId}`)
      .then((row) => !cancelled && setAgent(row))
      .catch(
        (e: unknown) =>
          !cancelled &&
          setError(
            e instanceof ApiRequestError && !e.code.startsWith('HTTP_')
              ? e.message
              : 'Não foi possível carregar o agente.',
          ),
      );
    return () => {
      cancelled = true;
    };
  }, [api, id, agentId]);

  const back = { href: `/admin/tenants/${id}`, label: 'Portal' };
  if (error) {
    return (
      <>
        <PageHeader back={back} title="Agente" />
        <Alert tone="error">{error}</Alert>
      </>
    );
  }
  if (!agent) return <Loading />;

  // Conversas só existem no motor interno; no GPTMaker ficam no próprio GPTMaker.
  const TABS = ALL_TABS.filter((t) => t.id !== 'chats' || agent.engine === 'internal');

  /** Setas, Home e End movem a seleção entre as abas (padrão ARIA de tabs). */
  function onTabKey(event: KeyboardEvent, index: number) {
    const last = TABS.length - 1;
    const next =
      event.key === 'ArrowRight'
        ? (index + 1) % TABS.length
        : event.key === 'ArrowLeft'
          ? (index + last) % TABS.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    const target = TABS[next]!;
    setTab(target.id);
    document.getElementById(`agent-tab-${target.id}`)?.focus();
  }

  return (
    <>
      <PageHeader
        back={back}
        title={agent.name}
        description={
          <span className="flex flex-wrap items-center gap-x-2">
            {agent.model ?? 'sem modelo'} ·{' '}
            <AgentEngine engine={agent.engine} gptmakerAgentId={agent.gptmakerAgentId} />
          </span>
        }
        aside={
          <Badge tone={agent.status === 'ACTIVE' ? 'green' : 'zinc'}>
            {AGENT_STATUS_LABELS[agent.status] ?? agent.status}
            {agent.inactiveReason ? ` · ${agent.inactiveReason}` : ''}
          </Badge>
        }
      />
      {agent.toolsWarning && (
        <Alert tone="warning" className="mb-4">
          O modelo deste agente não executa intenções e ele tem{' '}
          {agent.toolsWarning.activeIntentions} intenção(ões) ativa(s): elas não são usadas nas
          conversas.
        </Alert>
      )}
      <p className="mb-4 text-xs text-zinc-500">
        Somente leitura. Esta consulta ao conteúdo do agente foi registrada na auditoria.
      </p>

      <div
        role="tablist"
        aria-label="Seções do agente"
        className="mb-4 flex gap-1 border-b border-zinc-200"
      >
        {TABS.map((t, index) => (
          <button
            key={t.id}
            id={`agent-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls="agent-tabpanel"
            tabIndex={tab === t.id ? 0 : -1}
            onKeyDown={(e) => onTabKey(e, index)}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
              tab === t.id
                ? 'border-brand-600 text-brand-700'
                : 'border-transparent text-zinc-500 hover:text-zinc-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="agent-tabpanel" aria-labelledby={`agent-tab-${tab}`}>
        {tab === 'config' && <ConfigTab agent={agent} />}
        {tab === 'content' && <ContentTab agent={agent} />}
        {tab === 'usage' && <UsageTab tenantId={id} agentId={agentId} />}
        {tab === 'tools' && <ToolCallsTab tenantId={id} agentId={agentId} />}
        {tab === 'chats' && <ChatsTab tenantId={id} agentId={agentId} />}
      </div>
    </>
  );
}
