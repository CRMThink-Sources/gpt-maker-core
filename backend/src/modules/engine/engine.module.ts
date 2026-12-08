import { Module } from '@nestjs/common';
import { GptMakerModule } from '../gptmaker';
import { KnowledgeModule } from '../knowledge';
import { ModelsModule } from '../models';
import { ConversationEngines } from './conversation-engines';
import { ConversationHistoryRepository } from './conversation-history.repository';
import { ConversationHistoryService } from './conversation-history.service';
import { ConversationRetentionJob } from './conversation-retention.job';
import { EngineLimits } from './engine-limits';
import { GptMakerEngine } from './gptmaker.engine';
import { InternalEngine } from './internal.engine';
import { ResponseTraceRepository } from './response-trace.repository';

/** Motores de conversa do agente: GPTMaker e interno (spec internal-engine). */
@Module({
  imports: [GptMakerModule, KnowledgeModule, ModelsModule],
  providers: [
    GptMakerEngine,
    InternalEngine,
    ConversationEngines,
    ConversationHistoryRepository,
    ConversationHistoryService,
    ConversationRetentionJob,
    ResponseTraceRepository,
    EngineLimits,
  ],
  exports: [ConversationEngines, ResponseTraceRepository],
})
export class EngineModule {}
