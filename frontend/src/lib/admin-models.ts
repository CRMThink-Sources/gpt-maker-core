import type { CreditSuggestion, OpenRouterCatalogItem } from '@gptmaker/contracts';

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
): OpenRouterCatalogItem[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  const matches = items.filter((item) => {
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
