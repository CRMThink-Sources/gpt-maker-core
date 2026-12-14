import type { KNOWLEDGE_ORIGINS } from '@gptmaker/contracts';

/** Ponto de extensão do motor interno: trechos da base de conhecimento (spec agent-knowledge-base). */
export const KNOWLEDGE_PROVIDER = Symbol('KNOWLEDGE_PROVIDER');

/** Pergunta do cliente a um agente: só o que a busca precisa, sem depender do módulo `engine`. */
export interface KnowledgeQuery {
  tenantId: string;
  agentId: string;
  text: string;
}

/** Custo da busca (embedding da pergunta), somado ao uso da resposta. */
export interface KnowledgeUsage {
  tokens: number;
  costUsd: number;
}

/** De onde veio um trecho entregue ao modelo (spec agent-response-trace). */
export interface KnowledgeSource {
  trainingId: string;
  /**
   * Distância de cosseno até a pergunta: quanto menor, mais próximo. Trecho de origem `LEXICAL`
   * pode estar acima do limite e mesmo assim ter sido entregue.
   */
  distance: number;
  /** O mesmo texto que foi para o modelo. */
  content: string;
  /** Imagem do texto, em endereço público; o motor a envia se a resposta usar o trecho. */
  imageUrl?: string;
  /** Por qual busca o trecho entrou: sentido, palavras ou as duas (change busca-hibrida-conhecimento). */
  origin: KnowledgeOrigin;
}

export type KnowledgeOrigin = (typeof KNOWLEDGE_ORIGINS)[number];

/** Como terminou a busca (spec internal-engine): só números e o motivo, nunca texto. */
export interface KnowledgeLookup {
  /** Distância máxima aceita. */
  limit: number;
  /** Menor distância encontrada, mesmo acima do limite; nulo sem trecho válido. */
  nearest: number | null;
  /** Por que nenhum trecho foi usado; nulo quando algum foi. */
  empty: 'ABOVE_LIMIT' | 'NONE_INDEXED' | 'FAILED' | 'NO_TEXT' | null;
}

export interface KnowledgeResult {
  /** Trechos relevantes, do mais próximo ao menos; vazio quando nada é relevante. */
  snippets: string[];
  /** Origem de cada trecho, na mesma ordem de `snippets`; ausente quando não houve busca. */
  sources?: KnowledgeSource[];
  /** Ausente quando a busca nem chegou a gerar o vetor (sem texto, sem chave, falha). */
  usage?: KnowledgeUsage;
  /** Ausente só em quem não busca (`noKnowledge`). */
  lookup?: KnowledgeLookup;
}

export interface KnowledgeProvider {
  search(query: KnowledgeQuery): Promise<KnowledgeResult>;
}

export const noKnowledge: KnowledgeProvider = { search: async () => ({ snippets: [] }) };
