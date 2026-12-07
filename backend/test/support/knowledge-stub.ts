import type { KnowledgeService } from '../../src/modules/knowledge';

/** `KnowledgeService` sem efeito, para testes de treinamento que não exercitam a indexação. */
export const noopKnowledge = {
  requestIndex: async () => {},
  remove: async () => {},
  syncMeta: async () => {},
} as unknown as KnowledgeService;
