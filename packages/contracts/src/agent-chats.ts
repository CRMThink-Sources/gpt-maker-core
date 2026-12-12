import { z } from 'zod';
import { TOOL_CALL_KINDS, TOOL_CALL_OUTCOMES } from './admin-agent';

/**
 * Conversas do agente de motor interno e o rastro de cada resposta (specs agent-chats e
 * agent-response-trace): servidas ao portal e ao backoffice pelo mesmo serviço.
 */
export const CHATS_DEFAULT_LIMIT = 30;
export const CHATS_MAX_LIMIT = 100;

const limit = z.coerce.number().int().min(1).max(CHATS_MAX_LIMIT).default(CHATS_DEFAULT_LIMIT);

/** Cursor opaco: a tela só o devolve como veio em `nextCursor`. */
export const chatDialogsQuerySchema = z.object({
  cursor: z.string().min(1).max(300).optional(),
  limit,
});
export type ChatDialogsQuery = z.infer<typeof chatDialogsQuerySchema>;

export const chatMessagesQuerySchema = chatDialogsQuerySchema;
export type ChatMessagesQuery = ChatDialogsQuery;

export interface ChatDialogView {
  /** Identificador do diálogo no Bitrix24 (por exemplo `chat12600`). */
  dialogId: string;
  /** Nulo quando nenhuma mensagem do diálogo trouxe o nome do contato. */
  contactName: string | null;
  lastMessageAt: string;
  messageCount: number;
}

export interface ChatDialogPage {
  /** `false` quando o motor do agente não guarda conversas aqui (GPTMaker). */
  supported: boolean;
  /** Dias que o histórico é guardado: conversa mais antiga já foi apagada, não é "sem conversa". */
  retentionDays: number;
  items: ChatDialogView[];
  nextCursor: string | null;
}

export type ChatMessageRole = 'CUSTOMER' | 'AGENT';

export interface ChatMessageView {
  id: string;
  role: ChatMessageRole;
  content: string;
  createdAt: string;
  /** Só nas respostas do agente: existe rastro gravado para a janela. */
  hasTrace: boolean;
}

/** Etapa de cada chamada ao modelo numa resposta (spec engine-call-trace). */
export const MODEL_ROUND_STEPS = [
  'first',
  'tool_followup',
  'retry',
  'retry_nudge',
  'plan_b',
] as const;

/**
 * Uma chamada ao provedor do modelo, sem texto de conversa (spec engine-call-trace). Só o
 * backoffice a recebe: tokens expõem a margem.
 */
export interface TraceRoundView {
  step: (typeof MODEL_ROUND_STEPS)[number];
  /** Como o provedor encerrou (`stop`, `length`, `tool_calls`…); nulo na resposta neutra. */
  finishReason: string | null;
  promptTokens: number;
  completionTokens: number;
  durationMs: number;
  /** Quantas ferramentas o modelo pediu nesta chamada. */
  toolCalls: number;
  /** Posição da chamada para abrir o conteúdo (spec engine-call-payload); ausente se não gravado. */
  callIndex?: number;
}

/** Motivos de falha de resposta do motor interno (spec engine-call-trace); sem texto de erro. */
export const CHAT_FAILURE_REASONS = [
  'EMPTY_RESPONSE',
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_REJECTED',
  'TOOL_ROUNDS_EXCEEDED',
  'NOT_CONFIGURED',
  'UNKNOWN',
] as const;
export type ChatFailureReason = (typeof CHAT_FAILURE_REASONS)[number];

/** O que o portal mostra do motivo, sem o detalhe técnico. */
export const CHAT_FAILURE_CATEGORIES = ['RESPONSE', 'PROVIDER', 'CONFIGURATION'] as const;
export type ChatFailureCategory = (typeof CHAT_FAILURE_CATEGORIES)[number];

export function failureCategory(reason: ChatFailureReason): ChatFailureCategory {
  if (reason === 'PROVIDER_UNAVAILABLE' || reason === 'PROVIDER_REJECTED') return 'PROVIDER';
  if (reason === 'NOT_CONFIGURED') return 'CONFIGURATION';
  return 'RESPONSE';
}

/** Ferramenta que rodou antes da falha: só o que serve para entender, nunca argumento nem retorno. */
export interface ChatFailureToolView {
  kind: (typeof TOOL_CALL_KINDS)[number];
  name: string | null;
  outcome: (typeof TOOL_CALL_OUTCOMES)[number];
  durationMs: number;
}

/** Detalhe técnico da falha; só o backoffice o recebe. */
export interface ChatFailureDetail {
  reason: ChatFailureReason;
  attempts: number;
  rounds: TraceRoundView[];
  tools: ChatFailureToolView[];
}

/** Mensagem do cliente que o motor interno não conseguiu responder (spec engine-call-trace). */
export interface ChatFailureView {
  id: string;
  createdAt: string;
  category: ChatFailureCategory;
  /** O diálogo foi transferido ao operador por causa dessa falha. */
  handedOff: boolean;
  /** Só no backoffice. */
  detail?: ChatFailureDetail;
}

export interface ChatMessagePage {
  dialogId: string;
  contactName: string | null;
  /** Mais antigas primeiro dentro da página. */
  items: ChatMessageView[];
  /** Falhas de resposta no intervalo de tempo desta página, mais antigas primeiro. */
  failures: ChatFailureView[];
  nextCursor: string | null;
}

/** Por qual busca o trecho entrou: proximidade de sentido, palavras da pergunta ou as duas. */
export const KNOWLEDGE_ORIGINS = ['VECTOR', 'LEXICAL', 'BOTH'] as const;

/** Trecho da base de conhecimento que foi enviado ao modelo naquela resposta. */
export interface TraceKnowledgeView {
  trainingId: string;
  /** Nulo quando o treinamento foi apagado depois (o trecho gravado continua aqui). */
  trainingName: string | null;
  removed: boolean;
  /**
   * Distância de cosseno: quanto menor, mais próximo da pergunta. Trecho achado por palavras
   * (`origin` LEXICAL) pode estar acima do limite e mesmo assim ter sido entregue.
   */
  distance: number;
  /** Ausente em resposta anterior à busca por palavras (só havia busca por sentido). */
  origin?: (typeof KNOWLEDGE_ORIGINS)[number];
  content: string;
  truncated: boolean;
}

/** Ferramenta executada naquela resposta, na ordem em que rodou. */
export interface TraceToolView {
  kind: (typeof TOOL_CALL_KINDS)[number];
  /** Nulo quando o modelo chamou um nome que não existe. */
  name: string | null;
  outcome: (typeof TOOL_CALL_OUTCOMES)[number];
  durationMs: number;
  args: string;
  /** O texto que voltou ao agente. */
  output: string;
  /** Retorno estruturado das ações no Bitrix24 (tipo, resultado, ids, erro), quando houver. */
  detail: string | null;
  truncated: boolean;
}

/** Por que a busca de conhecimento não trouxe trecho (spec internal-engine); sem texto de ninguém. */
export const KNOWLEDGE_EMPTY_REASONS = [
  'ABOVE_LIMIT',
  'NONE_INDEXED',
  'FAILED',
  'NO_TEXT',
] as const;

/** Resultado da busca de conhecimento daquela resposta. */
export interface KnowledgeLookupView {
  /** Distância máxima aceita na época (cosseno). */
  limit: number;
  /** Menor distância encontrada, mesmo acima do limite; nulo sem trecho válido. */
  nearest: number | null;
  /** Motivo de nenhum trecho ter sido usado; nulo quando algum foi. */
  empty: (typeof KNOWLEDGE_EMPTY_REASONS)[number] | null;
}

export interface ResponseTraceView {
  /** Id da mensagem do agente a que o rastro pertence. */
  messageId: string;
  /**
   * `false` quando não há rastro gravado (resposta anterior ao recurso ou já apagada): as listas
   * vêm vazias e a tela explica isso em vez de dizer que nada foi usado.
   */
  recorded: boolean;
  knowledge: TraceKnowledgeView[];
  tools: TraceToolView[];
  /** Resultado da busca; nulo em resposta anterior ao recurso. */
  lookup: KnowledgeLookupView | null;
}

/**
 * Prompt exatamente como foi enviado ao modelo naquela resposta (spec internal-engine, "Prompt
 * enviado gravado no rastro da resposta"). Só o backoffice o recebe (design D5).
 */
export interface PromptSentView {
  /** Prompt de sistema; cortado no limite do rastro quando `truncated`. */
  system: string;
  truncated: boolean;
  /** Id do modelo no OpenRouter. */
  model: string;
  /** Limite de tokens de saída da primeira chamada. */
  maxTokens: number;
  /** Mensagens de histórico enviadas junto do prompt. */
  historyMessages: number;
  /** Nomes das ferramentas oferecidas ao modelo. */
  tools: string[];
}

/**
 * Consumo medido da resposta (spec internal-engine, design D5). Só o backoffice o recebe: o cliente
 * paga créditos fixos e tokens e custo expõem a margem. O custo estimado já inclui a embedding.
 */
export interface ResponseUsageView {
  /** Id do modelo no OpenRouter. */
  model: string;
  promptTokens: number;
  completionTokens: number;
  embeddingTokens: number;
  /** Tokens × preço gravado do modelo, mais a embedding da busca (USD). */
  estimatedCostUsd: number;
  /** Custo informado pelo OpenRouter (USD); pode ser menor que o estimado com cache. */
  reportedCostUsd: number | null;
}

/**
 * Rastro como o backoffice o lê: o do portal mais o prompt enviado (nulo se não foi gravado) e o
 * consumo (nulo antes do recurso, no teste do agente ou enquanto o worker não gravou o uso).
 */
export interface AdminResponseTraceView extends ResponseTraceView {
  prompt: PromptSentView | null;
  usage: ResponseUsageView | null;
  /** Chamadas ao modelo desta resposta; nulo nas anteriores ao recurso (spec engine-call-trace). */
  rounds: TraceRoundView[] | null;
}

/**
 * Request e response de uma chamada ao modelo (spec engine-call-payload). Só o backoffice a lê,
 * por rota auditada. `expired` = nunca gravado ou já apagado pela retenção.
 */
export interface CallPayloadView {
  expired: boolean;
  truncated: boolean;
  /** Tipo do erro quando a chamada falhou no provedor; a response vem nula. */
  errorKind: string | null;
  request: unknown;
  response: unknown;
}
