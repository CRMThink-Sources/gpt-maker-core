import {
  unsupportedFeaturesOf,
  type AvailableModel,
  type EngineKind,
  type UnsupportedFeature,
} from '@gptmaker/contracts';

/**
 * Motor do agente conforme o modelo escolhido na tela: o modelo atual mantém o motor atual; outro
 * modelo usa o motor informado na lista de modelos disponíveis (spec internal-engine).
 */
export function selectedEngine(
  models: AvailableModel[],
  current: { modelId: string; engine: EngineKind },
  selectedModelId: string,
): EngineKind {
  if (selectedModelId === current.modelId) return current.engine;
  return models.find((model) => model.id === selectedModelId)?.engine ?? current.engine;
}

/** Trocar de motor recomeça a conversa sem contexto: só segue com o aviso confirmado. */
export function needsEngineConfirmation(current: EngineKind, selected: EngineKind): boolean {
  return current !== selected;
}

/** Recursos que o motor não cobre; a tela avisa e desabilita o que depende deles. */
export function unsupportedOn(engine: EngineKind): UnsupportedFeature[] {
  return unsupportedFeaturesOf(engine);
}
