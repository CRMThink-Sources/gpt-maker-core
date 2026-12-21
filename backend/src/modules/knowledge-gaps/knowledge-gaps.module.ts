import { Global, Module } from '@nestjs/common';
import { ENGINE_GAP_RECORDER } from '../engine';
import { TenancyModule } from '../tenancy';
import { KnowledgeGapsController } from './knowledge-gaps.controller';
import { KnowledgeGapsRetentionJob } from './knowledge-gaps-retention.job';
import { KnowledgeGapsRepository } from './knowledge-gaps.repository';
import { KnowledgeGapsService } from './knowledge-gaps.service';

/**
 * Lacunas de conhecimento do agente de motor interno (spec agent-unanswered-questions). É
 * `@Global()` e o `EngineModule` não o importa: o `InternalEngine` resolve `ENGINE_GAP_RECORDER`
 * pelo contêiner, o mesmo desenho de `ENGINE_TOOLBOX` (design D3).
 */
@Global()
@Module({
  imports: [TenancyModule],
  controllers: [KnowledgeGapsController],
  providers: [
    KnowledgeGapsRepository,
    KnowledgeGapsService,
    KnowledgeGapsRetentionJob,
    { provide: ENGINE_GAP_RECORDER, useExisting: KnowledgeGapsService },
  ],
  exports: [ENGINE_GAP_RECORDER],
})
export class KnowledgeGapsModule {}
