export type EngineErrorKind = 'NOT_CONFIGURED' | 'NOT_READY';

/**
 * Motor sem condição de responder por configuração (agente sem espelho no GPTMaker, motor interno
 * desligado ou sem chave): repetir não resolve, a mensagem vai direto para a DLQ.
 */
export class EngineError extends Error {
  constructor(
    readonly kind: EngineErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}
