import type { McpConnectionView, McpToolView } from '@gptmaker/contracts';
import { errorMessage } from './agents';
import type { PlatformSessionClient } from './platform-session';

/** `api` da sessão do iframe (`useAppSession().api`). */
type Api = PlatformSessionClient['api'];

/** Campos do formulário de conexão; `value` vazio na edição mantém o cabeçalho atual. */
export interface McpConnectionBody {
  name: string;
  description: string;
  url: string;
  urlType: McpConnectionView['urlType'];
  authType: McpConnectionView['authType'];
  headers: { name: string; value?: string }[];
}

const base = (agentId: string) => `/app/agents/${encodeURIComponent(agentId)}/mcp-connections`;

export function listMcpConnections(api: Api, agentId: string): Promise<McpConnectionView[]> {
  return api<McpConnectionView[]>(base(agentId));
}

export function createMcpConnection(
  api: Api,
  agentId: string,
  body: McpConnectionBody,
): Promise<McpConnectionView> {
  return api<McpConnectionView>(base(agentId), { method: 'POST', body: JSON.stringify(body) });
}

export function updateMcpConnection(
  api: Api,
  agentId: string,
  id: string,
  body: McpConnectionBody,
): Promise<McpConnectionView> {
  return api<McpConnectionView>(`${base(agentId)}/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

export async function removeMcpConnection(api: Api, agentId: string, id: string): Promise<void> {
  await api<void>(`${base(agentId)}/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function listMcpTools(api: Api, agentId: string, id: string): Promise<McpToolView[]> {
  return api<McpToolView[]>(`${base(agentId)}/${encodeURIComponent(id)}/tools`);
}

export function setMcpToolActive(
  api: Api,
  agentId: string,
  id: string,
  toolId: string,
  active: boolean,
): Promise<McpToolView> {
  return api<McpToolView>(
    `${base(agentId)}/${encodeURIComponent(id)}/tools/${encodeURIComponent(toolId)}`,
    { method: 'PUT', body: JSON.stringify({ active }) },
  );
}

/** Inicia ou reinicia o OAuth; devolve a conexão com `authorizationUrl` para abrir a janela. */
export function authorizeMcpConnection(
  api: Api,
  agentId: string,
  id: string,
): Promise<McpConnectionView> {
  return api<McpConnectionView>(`${base(agentId)}/${encodeURIComponent(id)}/oauth/authorize`, {
    method: 'POST',
  });
}

/** Descarta a autorização em curso; a conexão segue aguardando. */
export async function cancelMcpAuthorization(api: Api, agentId: string, id: string): Promise<void> {
  await api<void>(`${base(agentId)}/${encodeURIComponent(id)}/oauth/authorize`, {
    method: 'DELETE',
  });
}

export type McpOAuthOutcome = 'connected' | 'failed';

/**
 * Escuta o aviso da janela de retorno (`/oauth/mcp/callback`). Só vale a mensagem que vem da API
 * (`event.origin`) e da janela que abrimos (`event.source`); o aviso traz só o resultado, nunca
 * `code` nem token. Devolve a função que para de escutar.
 */
export function listenMcpOAuth(
  popup: Window,
  apiBaseUrl: string,
  onResult: (outcome: McpOAuthOutcome) => void,
): () => void {
  let expected: string;
  try {
    expected = new URL(apiBaseUrl).origin;
  } catch {
    return () => undefined;
  }
  const handler = (event: MessageEvent) => {
    if (event.origin !== expected || event.source !== popup) return;
    const data = event.data as { type?: unknown; status?: unknown } | null;
    if (data?.type !== 'mcp-oauth') return;
    onResult(data.status === 'connected' ? 'connected' : 'failed');
  };
  window.addEventListener('message', handler);
  return () => window.removeEventListener('message', handler);
}

export function syncMcpTools(api: Api, agentId: string, id: string): Promise<McpToolView[]> {
  return api<McpToolView[]>(`${base(agentId)}/${encodeURIComponent(id)}/sync`, {
    method: 'POST',
  });
}

export const MCP_URL_TYPES: Record<McpConnectionView['urlType'], string> = {
  STREAMABLEHTTP: 'HTTP em streaming (recomendado)',
  SSE: 'SSE (eventos do servidor)',
};

export const MCP_STATUS: Record<
  McpConnectionView['status'],
  { label: string; tone: 'green' | 'red' | 'amber' }
> = {
  connected: { label: 'Conectado', tone: 'green' },
  error: { label: 'Com erro', tone: 'red' },
  pending_auth: { label: 'Aguardando autorização', tone: 'amber' },
  reauth_required: { label: 'Precisa autorizar de novo', tone: 'amber' },
};

/** Texto do erro da API (já em pt-BR e sem segredos) ou o padrão da ação. */
export function mcpErrorMessage(error: unknown, fallback: string): string {
  return errorMessage(error, fallback);
}

/** Corpo enviado pelo formulário: linhas sem nome saem; valor vazio vira "manter o atual". */
export function buildMcpBody(form: {
  name: string;
  description: string;
  url: string;
  urlType: McpConnectionBody['urlType'];
  headers: { name: string; value: string }[];
  /** Conexão por OAuth (só agente de motor interno): sem cabeçalhos. */
  oauth?: boolean;
}): McpConnectionBody {
  if (form.oauth) {
    return {
      name: form.name.trim(),
      description: form.description.trim(),
      url: form.url.trim(),
      urlType: form.urlType,
      authType: 'OAUTH',
      headers: [],
    };
  }
  const headers = form.headers
    .map((h) => ({ name: h.name.trim(), value: h.value }))
    .filter((h) => h.name)
    .map((h) => (h.value ? { name: h.name, value: h.value } : { name: h.name }));
  return {
    name: form.name.trim(),
    description: form.description.trim(),
    url: form.url.trim(),
    urlType: form.urlType,
    authType: headers.length > 0 ? 'HEADERS' : 'NO_OAUTH',
    headers,
  };
}
