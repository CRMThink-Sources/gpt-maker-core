import type {
  CreditSuggestion,
  ModelCapabilities,
  ModelCapabilitiesDrift,
  OpenRouterCatalogItem,
} from '@gptmaker/contracts';

const number = (value: number, maxDigits: number, minDigits = 2) =>
  value.toLocaleString('pt-BR', {
    minimumFractionDigits: minDigits,
    maximumFractionDigits: maxDigits,
  });

/** O OpenRouter publica USD por token; a tela mostra por milhão, como os provedores divulgam. */
export const perMillion = (usdPerToken: number): number =>
  // O toPrecision tira o ruído de ponto flutuante (0.0000004 × 1e6 = 0.39999999999999997).
  Number((usdPerToken * 1_000_000).toPrecision(12));

export const formatUsd = (value: number, maxDigits = 6): string =>
  `US$ ${number(value, maxDigits)}`;

export const formatBrl = (value: number, maxDigits = 4): string => `R$ ${number(value, maxDigits)}`;

/** Preço por 1 milhão de tokens, ou travessão quando o OpenRouter não informou um preço válido. */
export function formatPricePerMillion(usdPerToken: number | null): string {
  return usdPerToken === null ? '—' : formatUsd(perMillion(usdPerToken), 4);
}

/** Tamanho de contexto legível: 128000 → "128 mil", 1047576 → "1 mi". */
export function formatContext(tokens: number | null): string {
  if (tokens === null) return '—';
  if (tokens >= 1_000_000) return `${number(tokens / 1_000_000, 1, 0)} mi`;
  if (tokens >= 1_000) return `${number(tokens / 1_000, 0, 0)} mil`;
  return String(tokens);
}

export type CatalogItemState = 'ready' | 'registered' | 'unavailable';

/** `registered` e `unavailable` não podem ser cadastrados (spec openrouter-models). */
export function catalogItemState(item: OpenRouterCatalogItem): CatalogItemState {
  if (!item.available) return 'unavailable';
  return item.registered ? 'registered' : 'ready';
}

const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/**
 * Busca local por nome ou id (o catálogo tem centenas de modelos e já vem inteiro do servidor).
 * Cada termo digitado precisa aparecer; os cadastráveis vêm antes dos demais, mantendo a ordem.
 */
export function filterCatalog(
  items: OpenRouterCatalogItem[],
  query: string,
  options: { onlyTools?: boolean } = {},
): OpenRouterCatalogItem[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  const matches = items.filter((item) => {
    // Só quem informa suporte a ferramentas: desconhecido não entra neste filtro (spec).
    if (options.onlyTools && item.capabilities?.supportsTools !== true) return false;
    const haystack = normalize(`${item.name} ${item.id}`);
    return terms.every((term) => haystack.includes(term));
  });
  const rank = (item: OpenRouterCatalogItem) => (catalogItemState(item) === 'ready' ? 0 : 1);
  return matches
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index)
    .map(({ item }) => item);
}

export interface BreakdownLine {
  label: string;
  value: string;
}

/** A conta aberta da sugestão de créditos, termo a termo (spec openrouter-models). */
export function breakdownLines(suggestion: CreditSuggestion): BreakdownLine[] {
  const { terms } = suggestion;
  const inputUsd = terms.tokensIn * terms.pricePromptUsd;
  const outputUsd = terms.tokensOut * terms.priceCompletionUsd;
  const withMargin = suggestion.costBrl * (1 + terms.marginPct / 100);
  return [
    {
      label: 'Entrada',
      value: `${terms.tokensIn.toLocaleString('pt-BR')} tokens × ${formatUsd(perMillion(terms.pricePromptUsd), 4)} por 1M = ${formatUsd(inputUsd)}`,
    },
    {
      label: 'Saída',
      value: `${terms.tokensOut.toLocaleString('pt-BR')} tokens × ${formatUsd(perMillion(terms.priceCompletionUsd), 4)} por 1M = ${formatUsd(outputUsd)}`,
    },
    { label: 'Custo por resposta', value: formatUsd(suggestion.costUsd) },
    {
      label: 'Em reais',
      value: `${formatUsd(suggestion.costUsd)} × câmbio ${formatBrl(terms.usdBrl, 4)} = ${formatBrl(suggestion.costBrl)}`,
    },
    {
      label: 'Com a margem',
      value: `${formatBrl(suggestion.costBrl)} + ${number(terms.marginPct, 2, 0)}% = ${formatBrl(withMargin)}`,
    },
    { label: 'Valor de 1 crédito', value: formatBrl(terms.creditValueBrl) },
    {
      label: 'Sugestão',
      value: `${suggestion.credits} ${suggestion.credits === 1 ? 'crédito' : 'créditos'} por resposta`,
    },
  ];
}

export interface CapabilityBadge {
  key: string;
  label: string;
  tone: 'brand' | 'amber' | 'zinc';
}

/**
 * Selos de capacidade (spec openrouter-models). `null` = desconhecido: nenhum selo, a tela mostra
 * "Capacidades não informadas"; só lista informada sem `tools` vira "Sem ferramentas".
 */
export function capabilityBadges(capabilities: ModelCapabilities | null): CapabilityBadge[] {
  if (!capabilities) return [];
  const badges: CapabilityBadge[] = [
    capabilities.supportsTools
      ? { key: 'tools', label: 'Ferramentas', tone: 'brand' }
      : { key: 'no-tools', label: 'Sem ferramentas', tone: 'amber' },
  ];
  if (capabilities.reasoning) badges.push({ key: 'reasoning', label: 'Raciocínio', tone: 'zinc' });
  if (capabilities.structuredOutputs) {
    badges.push({ key: 'structured', label: 'Resposta estruturada', tone: 'zinc' });
  }
  const input = capabilities.inputModalities;
  if (input.includes('image')) badges.push({ key: 'image', label: 'Imagem', tone: 'zinc' });
  if (input.includes('file')) badges.push({ key: 'file', label: 'Arquivo', tone: 'zinc' });
  if (input.includes('audio')) badges.push({ key: 'audio', label: 'Áudio', tone: 'zinc' });
  return badges;
}

export const CAPABILITIES_UNKNOWN_LABEL = 'Capacidades não informadas';

const DRIFT_LABELS: Record<string, string> = {
  tools: 'Ferramentas',
  reasoning: 'Raciocínio',
  structured_outputs: 'Resposta estruturada',
  'input:image': 'Imagem (entrada)',
  'input:file': 'Arquivo (entrada)',
  'input:audio': 'Áudio (entrada)',
  'output:image': 'Imagem (saída)',
  'output:audio': 'Áudio (saída)',
};

const driftLabels = (keys: string[]) =>
  keys.map((key) => DRIFT_LABELS[key]).filter((label): label is string => Boolean(label));

/** Texto do aviso de divergência: o que entrou e o que saiu, com a perda de ferramentas em destaque. */
export function capabilitiesDriftSummary(drift: ModelCapabilitiesDrift): {
  headline: string;
  critical: boolean;
  added: string[];
  removed: string[];
} {
  if (!drift.recorded) {
    return {
      headline: 'Capacidades ainda não gravadas para este modelo',
      critical: false,
      added: [],
      removed: [],
    };
  }
  return {
    headline: drift.lostTools
      ? 'O OpenRouter deixou de informar suporte a ferramentas'
      : 'As capacidades mudaram no OpenRouter',
    critical: drift.lostTools,
    added: driftLabels(drift.added),
    removed: driftLabels(drift.removed),
  };
}
