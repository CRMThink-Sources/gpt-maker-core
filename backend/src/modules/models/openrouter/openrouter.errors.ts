export type OpenRouterErrorKind = 'UNAVAILABLE' | 'INVALID_RESPONSE';

/** Erro do catálogo do OpenRouter; `UNAVAILABLE` (rede, timeout, 5xx, circuito aberto) conta para o breaker. */
export class OpenRouterError extends Error {
  constructor(
    readonly kind: OpenRouterErrorKind,
    message: string,
    readonly circuitOpen = false,
  ) {
    super(`OpenRouter: ${message}`);
    this.name = 'OpenRouterError';
  }

  get isTransient(): boolean {
    return this.kind === 'UNAVAILABLE';
  }
}
