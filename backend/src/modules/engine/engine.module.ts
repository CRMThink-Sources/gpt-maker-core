import { Module } from '@nestjs/common';
import { GptMakerModule } from '../gptmaker';
import { KnowledgeModule } from '../knowledge';
import { ModelsModule } from '../models';
import { ConversationEngines } from './conversation-engines';
import { ConversationHistoryRepository } from './conversation-history.repository';
import { ConversationHistoryService } from './conversation-history.service';
import { ConversationRetentionJob } from './conversation-retention.job';
import { CallPayloadRepository } from './call-payload.repository';
import { EngineFailureRepository } from './engine-failure.repository';
import { EngineLimits } from './engine-limits';
import { GptMakerEngine } from './gptmaker.engine';
import { HandoffSummarizer } from './handoff-summary';
import { InternalEngine } from './internal.engine';
import { MediaProcessor } from './media/media-processor';
import { ResponseTraceRepository } from './response-trace.repository';

/** Motores de conversa do agente: GPTMaker e interno (spec internal-engine). */
@Module({
  imports: [GptMakerModule, KnowledgeModule, ModelsModule],
  providers: [
    GptMakerEngine,
    InternalEngine,
    MediaProcessor,
    ConversationEngines,
    ConversationHistoryRepository,
    ConversationHistoryService,
    ConversationRetentionJob,
    ResponseTraceRepository,
    EngineFailureRepository,
    CallPayloadRepository,
    EngineLimits,
    HandoffSummarizer,
  ],
  exports: [
    HandoffSummarizer,
    ConversationEngines,
    ConversationHistoryService,
    ResponseTraceRepository,
    EngineFailureRepository,
    CallPayloadRepository,
  ],
})
export class EngineModule {}
