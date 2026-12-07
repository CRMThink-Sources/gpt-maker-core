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

export interface KnowledgeResult {
  /** Trechos relevantes, do mais próximo ao menos; vazio quando nada é relevante. */
  snippets: string[];
  /** Ausente quando a busca nem chegou a gerar o vetor (sem texto, sem chave, falha). */
  usage?: KnowledgeUsage;
}

export interface KnowledgeProvider {
  search(query: KnowledgeQuery): Promise<KnowledgeResult>;
}

export const noKnowledge: KnowledgeProvider = { search: async () => ({ snippets: [] }) };
