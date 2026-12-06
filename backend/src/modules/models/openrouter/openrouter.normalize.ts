import { OpenRouterError } from './openrouter.errors';

/** Modelo do catálogo já normalizado: preços em USD por token, `null` quando inválidos. */
export interface NormalizedOpenRouterModel {
  id: string;
  name: string;
  contextLength: number | null;
  pricePromptUsd: number | null;
  priceCompletionUsd: number | null;
  /** `false` = sem preço válido, não pode ser cadastrado (spec openrouter-models). */
  available: boolean;
}

/**
 * O OpenRouter devolve o preço como texto por token (ex.: `"0.0000004"`). Ausente, vazio, não
 * numérico ou negativo (`"-1"` marca preço variável, como no `openrouter/auto`) vira `null`.
 * Zero é válido: modelo gratuito.
 */
export function parseTokenPrice(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== 'string' || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function parseContextLength(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

/** Converte a resposta de `GET /models`; itens sem `id` são ignorados, ids repetidos ficam com o primeiro. */
export function normalizeCatalog(payload: unknown): NormalizedOpenRouterModel[] {
  const data = (payload as { data?: unknown } | null | undefined)?.data;
  if (!Array.isArray(data)) {
    throw new OpenRouterError('INVALID_RESPONSE', 'resposta do catálogo sem a lista `data`');
  }
  const seen = new Set<string>();
  const models: NormalizedOpenRouterModel[] = [];
  for (const raw of data) {
    const item = raw as {
      id?: unknown;
      name?: unknown;
      context_length?: unknown;
      pricing?: { prompt?: unknown; completion?: unknown } | null;
    } | null;
    const id = typeof item?.id === 'string' ? item.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const pricePromptUsd = parseTokenPrice(item?.pricing?.prompt);
    const priceCompletionUsd = parseTokenPrice(item?.pricing?.completion);
    models.push({
      id,
      name: typeof item?.name === 'string' && item.name.trim() ? item.name.trim() : id,
      contextLength: parseContextLength(item?.context_length),
      pricePromptUsd,
      priceCompletionUsd,
      available: pricePromptUsd !== null && priceCompletionUsd !== null,
    });
  }
  return models;
}
