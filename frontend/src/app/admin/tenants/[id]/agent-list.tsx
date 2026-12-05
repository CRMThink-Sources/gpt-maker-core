import type { AdminTenantDetail } from '@gptmaker/contracts';
import Link from 'next/link';
import { Badge } from '@/components/ui';
import { AGENT_STATUS_LABELS } from '@/lib/admin-agent';
import { AgentEngine } from '../../agent-engine';

/** Agentes do portal; o nome abre a visão somente leitura do agente (spec agent-admin-view). */
export function TenantAgentList({
  tenantId,
  agents,
}: {
  tenantId: string;
  agents: AdminTenantDetail['agentList'];
}) {
  return (
    <ul className="divide-y divide-zinc-100">
      {agents.map((a) => (
        <li key={a.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
          <div>
            <Link
              href={`/admin/tenants/${tenantId}/agents/${a.id}`}
              className="font-medium text-zinc-900 hover:text-brand-700 hover:underline"
            >
              {a.name}
            </Link>
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-zinc-500">
              {a.model ?? 'sem modelo'} ·{' '}
              <AgentEngine engine={a.engine} gptmakerAgentId={a.gptmakerAgentId} />
            </p>
          </div>
          <Badge tone={a.status === 'ACTIVE' ? 'green' : 'zinc'}>
            {AGENT_STATUS_LABELS[a.status] ?? a.status}
            {a.inactiveReason ? ` · ${a.inactiveReason}` : ''}
          </Badge>
        </li>
      ))}
    </ul>
  );
}
