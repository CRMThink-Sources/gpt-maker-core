import type { AgentResultsView, ResultsPeriod } from '@gptmaker/contracts';

/** Função de chamada da API (`useAppSession().api`). */
type Api = <T>(path: string, init?: RequestInit) => Promise<T>;

/** Cliente do painel de resultados do agente (spec agent-results-panel). */
export function resultsClient(api: Api, agentId: string) {
  const base = `/app/agents/${encodeURIComponent(agentId)}/resultados`;
  return {
    get: (days: ResultsPeriod) => api<AgentResultsView>(`${base}?days=${days}`),
  };
}
