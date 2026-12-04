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
export { assertAssignable, isAssignable } from './internal-model-guard';
export { InternalModelService, type TenantAccessChange } from './internal-model.service';
