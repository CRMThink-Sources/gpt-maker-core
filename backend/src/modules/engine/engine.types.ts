import type { EngineKind } from '@gptmaker/contracts';

/** Mídia recebida do cliente, já resolvida para um link que o motor consegue baixar. */
export interface EngineAttachment {
  kind: 'image' | 'audio' | 'video' | 'document';
  url: string;
  fileName?: string;
}

/** Uma pergunta ao motor: o diálogo, o texto e os anexos (spec internal-engine). */
export interface EngineInput {
  engine: EngineKind;
  tenantId: string;
  agentId: string;
  /** Agente no GPTMaker; `null` em agente de motor interno. */
  gptmakerAgentId: string | null;
  /** Contexto da conversa: `tenantId:dialogId` no canal; o contexto próprio no teste. */
  contextId: string;
  chatName?: string;
  text: string;
  attachments: EngineAttachment[];
  /** Chave idempotente da mensagem (a mesma do evento de uso). */
  messageId: string;
  source: 'channel' | 'test';
  /**
   * Preenchido pelo próprio motor interno antes de chamar as ferramentas: o modelo do agente está
   * gravado como sem suporte a ferramentas (`registrar_lacuna` não deve ser oferecida).
   */
  modelLacksTools?: boolean;
}

/** Uso medido pelo motor interno; o GPTMaker não informa tokens. */
export interface EngineUsage {
  promptTokens: number;
  completionTokens: number;
  /** Custo informado pelo OpenRouter, quando vier (USD). */
  reportedCostUsd?: number | null;
  /** Busca na base de conhecimento (embedding da pergunta); ausente quando não houve busca. */
  embeddingTokens?: number;
  embeddingCostUsd?: number;
  /** Transcrição de áudio e leitura de documento (spec agent-media-understanding). */
  mediaCostUsd?: number;
  audioSeconds?: number;
}

/** Resposta neutra: o canal e o teste não conhecem o formato de cada motor. */
export interface EngineReply {
  message?: string | null;
  images?: string[] | null;
  audios?: string[] | null;
  documents?: string[] | null;
  usage?: EngineUsage;
  /** Passar o diálogo a um humano depois de entregar esta resposta (limite diário, design D11). */
  handoff?: boolean;
  /** `false`: aviso do sistema, não uma resposta do modelo; não gera débito nem uso. */
  billable?: boolean;
}

export interface ConversationEngine {
  /** `null` quando não há o que responder (sem texto nem anexo utilizável, áudio ignorado). */
  reply(input: EngineInput): Promise<EngineReply | null>;
}
