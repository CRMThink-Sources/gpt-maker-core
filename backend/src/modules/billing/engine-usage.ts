import { Counter } from 'prom-client';
import { metricsRegistry } from '../../shared/metrics/metrics';

/** Uso medido pelo motor interno, levado no evento `usage.response` (spec internal-engine). */
export interface EngineUsageEvent {
  engine: 'internal';
  promptTokens: number;
  completionTokens: number;
  /** Custo informado pelo OpenRouter (USD), quando vier. */
  reportedCostUsd?: number | null;
  /** Busca na base de conhecimento: tokens e custo do embedding da pergunta (spec agent-knowledge-base). */
  embeddingTokens?: number;
  embeddingCostUsd?: number;
  /** Transcrição de áudio e leitura de documento (spec agent-media-understanding). */
  mediaCostUsd?: number;
  audioSeconds?: number;
}

/** Uso medido pelo motor, como o `EngineReply` o devolve, para o formato do evento. */
export function engineUsageEvent(usage: {
  promptTokens: number;
  completionTokens: number;
  reportedCostUsd?: number | null;
  embeddingTokens?: number;
  embeddingCostUsd?: number;
  mediaCostUsd?: number;
  audioSeconds?: number;
}): EngineUsageEvent {
  return {
    engine: 'internal',
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    reportedCostUsd: usage.reportedCostUsd ?? null,
    embeddingTokens: usage.embeddingTokens ?? 0,
    embeddingCostUsd: usage.embeddingCostUsd ?? 0,
    mediaCostUsd: usage.mediaCostUsd ?? 0,
    audioSeconds: usage.audioSeconds ?? 0,
  };
}

/** Preço do modelo em USD por token, como gravado no cadastro (ausente = 0). */
export interface ModelTokenPrices {
  pricePromptUsd: number | null;
  priceCompletionUsd: number | null;
}

/** Custo estimado em USD: tokens × preço gravado do modelo (design D10). */
export function estimateCostUsd(
  usage: Pick<EngineUsageEvent, 'promptTokens' | 'completionTokens'>,
  prices: ModelTokenPrices,
): number {
  return (
    usage.promptTokens * (prices.pricePromptUsd ?? 0) +
    usage.completionTokens * (prices.priceCompletionUsd ?? 0)
  );
}

export interface MarginInput {
  estimatedCostUsd: number;
  usdBrl: number;
  creditsDebited: number;
  creditValueBrl: number;
}

/**
 * Margem de uma resposta: valor em reais dos créditos debitados menos o custo estimado em reais.
 * `loss` = custo acima da receita (o débito é fixo; este é o alerta operacional).
 */
export function marginOf(input: MarginInput): {
  revenueBrl: number;
  costBrl: number;
  marginBrl: number;
  loss: boolean;
} {
  const revenueBrl = input.creditsDebited * input.creditValueBrl;
  const costBrl = input.estimatedCostUsd * input.usdBrl;
  const marginBrl = revenueBrl - costBrl;
  return { revenueBrl, costBrl, marginBrl, loss: costBrl > revenueBrl };
}

/** Respostas do motor interno cujo custo estimado superou o valor dos créditos debitados. */
export const engineMarginLossTotal = new Counter({
  name: 'engine_margin_loss_total',
  help: 'Respostas do motor interno com custo estimado acima do valor dos créditos debitados',
  labelNames: ['model'],
  registers: [metricsRegistry],
});
