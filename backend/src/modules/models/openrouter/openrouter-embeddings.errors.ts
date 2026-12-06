export type OpenRouterEmbeddingsErrorKind =
  'VALIDATION' | 'UNAUTHORIZED' | 'RATE_LIMITED' | 'UPSTREAM' | 'INVALID_RESPONSE' | 'TIMEOUT';

/**
 * Erro do endpoint de embeddings do OpenRouter (design D8 de `motor-conhecimento`).
 * `VALIDATION`, `UNAUTHORIZED` e `INVALID_RESPONSE` são permanentes; `RATE_LIMITED`, `UPSTREAM` e
 * `TIMEOUT` são transitórios. A mensagem nunca carrega a chave de API nem o texto enviado.
 */
export class OpenRouterEmbeddingsError extends Error {
  constructor(
    readonly kind: OpenRouterEmbeddingsErrorKind,
    message: string,
    readonly status?: number,
    readonly circuitOpen = false,
  ) {
    super(`OpenRouter embeddings: ${message}`);
    this.name = 'OpenRouterEmbeddingsError';
  }

  get isTransient(): boolean {
    return this.kind === 'RATE_LIMITED' || this.kind === 'UPSTREAM' || this.kind === 'TIMEOUT';
  }

  get isPermanent(): boolean {
    return !this.isTransient;
  }
}
