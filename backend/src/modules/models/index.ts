// API pública do módulo: outros módulos só importam daqui.
export {
  ModelCatalogService,
  type AffectedAgent,
  type AiModel,
  type AllowedModel,
} from './model-catalog.service';
export { ModelsModule } from './models.module';
export { suggestCredits, type PricingSettingsValues, type TokenPrices } from './credit-suggestion';
export { OpenRouterCatalogService } from './openrouter/openrouter-catalog.service';
export { PricingSettingsService } from './pricing-settings.service';
export {
  assertAssignable,
  configureInternalEngine,
  engineOf,
  isAssignable,
  isInternalEngineEnabled,
} from './internal-model-guard';
export { lacksTools } from './model-capabilities';
export { InternalModelService, type TenantAccessChange } from './internal-model.service';
export {
  OpenRouterChatClient,
  type ChatCompletion,
  type ChatContentPart,
  type ChatMessage,
  type ChatRequest,
  type ChatTool,
  type ChatToolCall,
  type ParsedPdf,
  type PdfEngine,
  type Transcription,
} from './openrouter/openrouter-chat.client';
export {
  OpenRouterChatError,
  type OpenRouterChatErrorKind,
} from './openrouter/openrouter-chat.errors';
export {
  OpenRouterEmbeddingsClient,
  type EmbeddingResult,
} from './openrouter/openrouter-embeddings.client';
export {
  OpenRouterEmbeddingsError,
  type OpenRouterEmbeddingsErrorKind,
} from './openrouter/openrouter-embeddings.errors';
