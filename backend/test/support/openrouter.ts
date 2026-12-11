import type { NormalizedOpenRouterModel } from '../../src/modules/models/openrouter/openrouter.normalize';
import { DomainError } from '../../src/shared/http/api-exception.filter';
import type { OpenRouterCatalogService } from '../../src/modules/models/openrouter/openrouter-catalog.service';

/** Item do catálogo com preço por milhão de tokens (como os provedores publicam). */
export function catalogModel(
  id: string,
  perMillion: { prompt: number; completion: number } | null = { prompt: 0.4, completion: 1.6 },
  over: Partial<NormalizedOpenRouterModel> = {},
): NormalizedOpenRouterModel {
  return {
    id,
    name: id,
    contextLength: 128_000,
    pricePromptUsd: perMillion ? perMillion.prompt / 1_000_000 : null,
    priceCompletionUsd: perMillion ? perMillion.completion / 1_000_000 : null,
    available: perMillion !== null,
    capabilities: null,
    ...over,
  };
}

/**
 * Catálogo do OpenRouter falso e mutável: `models` pode ser trocado no meio do teste (preço que
 * muda) e `down = true` simula o OpenRouter fora do ar sem nenhuma cópia.
 */
export class FakeOpenRouterCatalog {
  models: NormalizedOpenRouterModel[];
  down = false;

  constructor(models: NormalizedOpenRouterModel[] = []) {
    this.models = models;
  }

  async get() {
    if (this.down) {
      throw new DomainError('OPENROUTER_CATALOG_UNAVAILABLE', 'catálogo indisponível', 503);
    }
    return { models: this.models, stale: false, fetchedAt: new Date() };
  }

  async getOrNull() {
    return this.down ? null : this.get();
  }

  asService(): OpenRouterCatalogService {
    return this as unknown as OpenRouterCatalogService;
  }
}
