// API pública do módulo: outros módulos só importam daqui.
export { HandoffSummarizer, type HandoffSummary, type HandoffTranscript } from './handoff-summary';
export { ConversationEngines } from './conversation-engines';
export { EngineError, type EngineErrorKind } from './engine.errors';
export { EngineModule } from './engine.module';
export type {
  ConversationEngine,
  EngineAttachment,
  EngineInput,
  EngineReply,
  EngineUsage,
} from './engine.types';
export {
  ENGINE_GAP_RECORDER,
  ENGINE_TOOLBOX,
  GAP_TOOL_NAME,
  noTools,
  type EngineToolbox,
  type GapRecord,
  type GapRecorder,
  type ToolOffer,
  type ToolRunResult,
  type ToolTrace,
} from './internal-extensions';
export { ConversationHistoryService, approxTokens } from './conversation-history.service';
export { ConversationRetentionJob } from './conversation-retention.job';
export { EngineFailureRepository, type StoredFailure } from './engine-failure.repository';
export { CallPayloadRepository, type StoredCallPayload } from './call-payload.repository';
export { parseRounds } from './model-rounds';
export { ResponseTraceRepository, type StoredResponseTrace } from './response-trace.repository';
export {
  parseLookup,
  parsePromptBlob,
  parseTraceBlob,
  type StoredTraceKnowledge,
  type StoredTraceTool,
} from './response-trace';
