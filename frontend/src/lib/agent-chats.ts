import type {
  AdminResponseTraceView,
  ResponseAnalysisRequest,
  ResponseAnalysisResult,
  ResponseAnalysisState,
  CallPayloadView,
  ChatDialogPage,
  ChatMessagePage,
  ResponseTraceView,
  TraceKnowledgeView,
} from '@gptmaker/contracts';

/** Função de chamada da API (`useAppSession().api` no portal, `useAdmin().api` no backoffice). */
type Api = <T>(path: string, init?: RequestInit) => Promise<T>;

/**
 * Cliente das conversas do agente e do rastro das respostas (spec agent-chats). O mesmo formato
 * serve ao portal (`/app/agents/:id/chats`) e ao backoffice (`/admin/tenants/:t/agents/:a/chats`):
 * só muda a base.
 */
export function chatsClient(api: Api, base: string) {
  const page = (cursor?: string | null) => (cursor ? `?cursor=${encodeURIComponent(cursor)}` : '');
  const dialog = (dialogId: string) => `${base}/${encodeURIComponent(dialogId)}`;
  return {
    dialogs: (cursor?: string | null) => api<ChatDialogPage>(`${base}${page(cursor)}`),
    messages: (dialogId: string, cursor?: string | null) =>
      api<ChatMessagePage>(`${dialog(dialogId)}/messages${page(cursor)}`),
    trace: (dialogId: string, messageId: string) =>
      api<ResponseTraceView>(`${dialog(dialogId)}/messages/${encodeURIComponent(messageId)}/trace`),
    /** Só no portal: análises por IA já feitas da resposta e o custo de uma nova (spec agent-response-analysis). */
    analysisState: (dialogId: string, messageId: string) =>
      api<ResponseAnalysisState>(
        `${dialog(dialogId)}/messages/${encodeURIComponent(messageId)}/analysis`,
      ),
    analyze: (dialogId: string, messageId: string, body: ResponseAnalysisRequest) =>
      api<ResponseAnalysisResult>(
        `${dialog(dialogId)}/messages/${encodeURIComponent(messageId)}/analysis`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
    /** Só no backoffice: request e response de uma chamada ao modelo (spec engine-call-payload). */
    responseCall: (dialogId: string, messageId: string, callIndex: number) =>
      api<CallPayloadView>(
        `${dialog(dialogId)}/messages/${encodeURIComponent(messageId)}/calls/${callIndex}`,
      ),
    failureCall: (dialogId: string, failureId: string, callIndex: number) =>
      api<CallPayloadView>(
        `${dialog(dialogId)}/failures/${encodeURIComponent(failureId)}/calls/${callIndex}`,
      ),
    /** Só no backoffice: o rastro traz também o prompt enviado (a rota do portal nunca o devolve). */
    adminTrace: (dialogId: string, messageId: string) =>
      api<AdminResponseTraceView>(
        `${dialog(dialogId)}/messages/${encodeURIComponent(messageId)}/trace`,
      ),
  };
}

export const portalChatsBase = (agentId: string) =>
  `/app/agents/${encodeURIComponent(agentId)}/chats`;

export const adminChatsBase = (tenantId: string, agentId: string) =>
  `/admin/tenants/${encodeURIComponent(tenantId)}/agents/${encodeURIComponent(agentId)}/chats`;

/** Nome do contato ou, sem ele, o identificador do diálogo. */
export const contactLabel = (contactName: string | null, dialogId: string): string =>
  contactName?.trim() || dialogId;

/** Junta a página nova ao que já está na tela, sem repetir itens (o cursor pode se sobrepor). */
export function mergeById<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  const seen = new Set(current.map((item) => item.id));
  return [...current, ...incoming.filter((item) => !seen.has(item.id))];
}

export function mergeDialogs<T extends { dialogId: string }>(current: T[], incoming: T[]): T[] {
  const seen = new Set(current.map((item) => item.dialogId));
  return [...current, ...incoming.filter((item) => !seen.has(item.dialogId))];
}

/** Proximidade de 0 a 100% a partir da distância de cosseno (0 = idêntico); só para exibir. */
export function proximityPercent(distance: number): number {
  return Math.round(Math.min(1, Math.max(0, 1 - distance)) * 100);
}

/** Retorno estruturado (JSON) indentado para leitura; texto que não é JSON volta como está. */
export function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** Nome do treinamento na janela: removido e sem nome têm texto próprio na tela. */
export type KnowledgeLabel = 'name' | 'removed' | 'unknown';
export const knowledgeLabelKind = (item: TraceKnowledgeView): KnowledgeLabel =>
  item.removed ? 'removed' : item.trainingName ? 'name' : 'unknown';
