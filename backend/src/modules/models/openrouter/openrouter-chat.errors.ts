export type OpenRouterChatErrorKind =
  'VALIDATION' | 'UNAUTHORIZED' | 'RATE_LIMITED' | 'UPSTREAM' | 'INVALID_RESPONSE' | 'TIMEOUT';

/**
 * Erro do chat do OpenRouter (design D5). `VALIDATION`, `UNAUTHORIZED` e `INVALID_RESPONSE` são
 * permanentes (repetir não resolve); `RATE_LIMITED`, `UPSTREAM` e `TIMEOUT` são transitórios. A
 * mensagem nunca carrega a chave de API nem o conteúdo da conversa.
 */
export class OpenRouterChatError extends Error {
  constructor(
    readonly kind: OpenRouterChatErrorKind,
    message: string,
    readonly status?: number,
    readonly circuitOpen = false,
  ) {
    super(`OpenRouter chat: ${message}`);
    this.name = 'OpenRouterChatError';
  }

  get isTransient(): boolean {
    return this.kind === 'RATE_LIMITED' || this.kind === 'UPSTREAM' || this.kind === 'TIMEOUT';
  }

  get isPermanent(): boolean {
    return !this.isTransient;
  }
}
