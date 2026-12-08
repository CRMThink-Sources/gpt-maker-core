// API pública do módulo: outros módulos só importam daqui.
export { KnowledgeModule } from './knowledge.module';
export { KnowledgeService } from './knowledge.service';
export {
  KNOWLEDGE_PROVIDER,
  noKnowledge,
  type KnowledgeLookup,
  type KnowledgeProvider,
  type KnowledgeQuery,
  type KnowledgeResult,
  type KnowledgeSource,
  type KnowledgeUsage,
} from './knowledge.types';
