import type { ModelCapabilities, ModelCapabilitiesDrift } from '@gptmaker/contracts';
import type { NormalizedOpenRouterModel } from './openrouter/openrouter.normalize';

/** Só o que a tela do operador mostra: os demais parâmetros (`top_p`…) seriam aviso sem conteúdo. */
const RELEVANT_PARAMETERS = new Set(['tools', 'reasoning', 'structured_outputs']);

/** Chaves comparáveis: parâmetros relevantes e modalidades prefixadas por sentido. */
function keysOf(capabilities: ModelCapabilities): Set<string> {
  return new Set([
    ...capabilities.parameters.filter((p) => RELEVANT_PARAMETERS.has(p)),
    ...capabilities.inputModalities.map((m) => `input:${m}`),
    ...capabilities.outputModalities.map((m) => `output:${m}`),
  ]);
}

/**
 * Aviso de divergência de capacidades (spec openrouter-models, design D4): só existe quando o
 * catálogo atual informa capacidades e elas diferem das gravadas. Modelo sumido do catálogo ou sem
 * `supported_parameters` não gera aviso (desconhecido não é perda). Modelo cadastrado antes das
 * capacidades (`recorded = null`) gera aviso para o operador poder gravar a primeira foto. Nunca
 * altera o que está gravado.
 */
export function detectCapabilitiesDrift(
  recorded: ModelCapabilities | null,
  current: NormalizedOpenRouterModel | undefined,
): ModelCapabilitiesDrift | null {
  const now = current?.capabilities;
  if (!now) return null;
  if (!recorded) {
    return { current: now, recorded: false, lostTools: false, added: [], removed: [] };
  }
  const before = keysOf(recorded);
  const after = keysOf(now);
  const added = [...after].filter((key) => !before.has(key)).sort();
  const removed = [...before].filter((key) => !after.has(key)).sort();
  if (added.length === 0 && removed.length === 0) return null;
  return {
    current: now,
    recorded: true,
    lostTools: recorded.supportsTools && !now.supportsTools,
    added,
    removed,
  };
}
