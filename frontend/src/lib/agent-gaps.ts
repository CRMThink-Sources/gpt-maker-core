import type { AgentGapListView, AgentGapView, GapState } from '@gptmaker/contracts';

/** Função de chamada da API (`useAppSession().api`). */
type Api = <T>(path: string, init?: RequestInit) => Promise<T>;

/** Avisa o layout do agente de que o número de pendentes mudou (selo da aba). */
export const GAPS_CHANGED_EVENT = 'agent-gaps:changed';

export const portalGapsBase = (agentId: string) =>
  `/app/agents/${encodeURIComponent(agentId)}/lacunas`;

export interface GapListParams {
  state: GapState | 'TODAS';
  q?: string;
  cursor?: string | null;
  limit?: number;
}

/** Cliente das lacunas do agente (spec agent-unanswered-questions); só o motor interno responde. */
export function gapsClient(api: Api, agentId: string) {
  const base = portalGapsBase(agentId);
  const post = (id: string, action: string, body?: object) =>
    api<AgentGapView>(`${base}/${encodeURIComponent(id)}/${action}`, {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    });
  return {
    list: ({ state, q, cursor, limit }: GapListParams) => {
      const query = new URLSearchParams({ state });
      if (q?.trim()) query.set('q', q.trim());
      if (cursor) query.set('cursor', cursor);
      if (limit) query.set('limit', String(limit));
      return api<AgentGapListView>(`${base}?${query}`);
    },
    ignore: (id: string) => post(id, 'ignorar'),
    reopen: (id: string) => post(id, 'reabrir'),
    resolve: (id: string, trainingId: string) => post(id, 'resolver', { trainingId }),
  };
}
