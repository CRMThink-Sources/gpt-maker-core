import type {
  AgentChannelOptions,
  AgentChannelState,
  AgentChannelStatusMap,
  ChannelCurrentBot,
  ChannelHasOtherBotDetails,
} from '@gptmaker/contracts';
import { ApiRequestError, type PlatformSessionClient } from './platform-session';

/** `api` da sessão do iframe (`useAppSession().api`). */
type Api = PlatformSessionClient['api'];

const base = (agentId: string) => `/app/agents/${encodeURIComponent(agentId)}/channel`;

/** Onde o agente atende hoje (lido do Bitrix a cada consulta). */
export function getChannelState(api: Api, agentId: string): Promise<AgentChannelState> {
  return api<AgentChannelState>(base(agentId));
}

/** Canais abertos do portal, com quem atende cada um. */
export function getChannelOptions(api: Api, agentId: string): Promise<AgentChannelOptions> {
  return api<AgentChannelOptions>(`${base(agentId)}/options`);
}

/** `replace`: o canal já tem outro bot e o cliente confirmou a troca. */
export function attachChannel(
  api: Api,
  agentId: string,
  lineId: number,
  replace: boolean,
): Promise<AgentChannelState> {
  return api<AgentChannelState>(`${base(agentId)}/${lineId}`, {
    method: 'PUT',
    body: JSON.stringify({ replace }),
  });
}

export function detachChannel(
  api: Api,
  agentId: string,
  lineId: number,
): Promise<AgentChannelState> {
  return api<AgentChannelState>(`${base(agentId)}/${lineId}`, { method: 'DELETE' });
}

/** Estado de todos os agentes numa só consulta (selo da lista). */
export function getChannelStatusMap(api: Api): Promise<AgentChannelStatusMap> {
  return api<AgentChannelStatusMap>('/app/agent-channels/status');
}

/** Trocar o bot do canal pede confirmação quando o canal já tem outro atendente. */
export function needsReplace(current: ChannelCurrentBot): boolean {
  return current.kind === 'otherAgent' || current.kind === 'external';
}

/** 409 `CHANNEL_HAS_OTHER_BOT`: quem atende o canal agora (alguém mudou o canal desde a lista). */
export function otherBotOf(error: unknown): ChannelHasOtherBotDetails | null {
  if (error instanceof ApiRequestError && error.code === 'CHANNEL_HAS_OTHER_BOT') {
    return (error.details as ChannelHasOtherBotDetails | undefined) ?? null;
  }
  return null;
}

const MANUAL_CODES = new Set(['CHANNEL_NO_PERMISSION', 'CHANNEL_NOT_CONFIRMED']);

/** Nesses erros o cliente ainda consegue concluir pelo Bitrix: mostrar o caminho manual. */
export function showsManualPath(error: unknown): boolean {
  return error instanceof ApiRequestError && MANUAL_CODES.has(error.code);
}
