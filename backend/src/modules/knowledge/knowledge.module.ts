import { Module } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { EMBEDDING_DIMENSIONS } from '../../shared/database/schema/index';
import { AgentsModule } from '../agents';
import { ModelsModule, OpenRouterEmbeddingsClient } from '../models';
import { KNOWLEDGE_PROVIDER } from './knowledge.types';
import { KnowledgeAgentListener } from './knowledge-agent.listener';
import { KnowledgeIndexConsumer } from './knowledge-index.consumer';
import { KnowledgeIndexQueue } from './knowledge-index.queue';
import { KnowledgeIndexer } from './knowledge-indexer.service';
import { KnowledgeRepository } from './knowledge.repository';
import { KnowledgeService } from './knowledge.service';

/** Base de conhecimento do motor interno: indexação e busca (spec agent-knowledge-base). */
@Module({
  imports: [AgentsModule, ModelsModule],
  providers: [
    KnowledgeRepository,
    KnowledgeIndexer,
    KnowledgeIndexQueue,
    KnowledgeIndexConsumer,
    KnowledgeService,
    KnowledgeAgentListener,
    { provide: KNOWLEDGE_PROVIDER, useExisting: KnowledgeService },
    {
      provide: OpenRouterEmbeddingsClient,
      inject: [ENV],
      useFactory: (env: Env) =>
        new OpenRouterEmbeddingsClient({
          baseUrl: env.OPENROUTER_API_URL,
          apiKey: env.OPENROUTER_API_KEY,
          model: env.EMBEDDING_MODEL,
          dimensions: EMBEDDING_DIMENSIONS,
          timeoutMs: env.EMBEDDING_TIMEOUT_MS,
        }),
    },
  ],
  exports: [KnowledgeService, KNOWLEDGE_PROVIDER, KnowledgeIndexConsumer],
})
export class KnowledgeModule {}
