/**
 * Resposta vazia do modelo (spec internal-engine, "Resposta vazia depois de ferramenta
 * executada"). Modelo de raciocínio costuma ficar mudo depois de uma ferramenta; como a ação já
 * foi feita, falhar a mensagem deixaria o cliente sem resposta e o diálogo iria ao operador.
 */

/**
 * Instrução da nova tentativa. Vai como mensagem `user` depois das mensagens de ferramenta: é a
 * única forma que todos os modelos do OpenRouter aceitam nesse ponto (`system` no meio da conversa
 * é recusado por alguns). Não é gravada no histórico.
 */
export const EMPTY_AFTER_TOOL_NUDGE =
  '[Instrução do sistema] As ações pedidas já foram executadas. Responda agora ao cliente, em texto, no tom e nas regras das instruções, com base nos resultados acima. Não repita as ações.';

/** Resposta neutra do plano B: sem prometer transferência, para não contradizer o agente. */
export const EMPTY_AFTER_TOOL_REPLY =
  'Certo, anotei as suas informações. Só um instante, por favor.';

export type EmptyReplyStep =
  /** Nova tentativa com mais espaço e raciocínio curto (comportamento de antes). */
  | 'retry'
  /** Nova tentativa que também manda o modelo responder em texto. */
  | 'retry_with_nudge'
  /** Entrega a resposta neutra em vez de falhar. */
  | 'fallback'
  /** Devolve vazio: a mensagem falha como antes (DLQ e atendente). */
  | 'fail';

/**
 * O que fazer com uma resposta vazia. `toolRanOk` = alguma ferramenta desta mensagem terminou com
 * sucesso; ferramenta que falhou não conta (o cliente deve saber, e o atendente assume).
 */
export function emptyReplyStep(retried: boolean, toolRanOk: boolean): EmptyReplyStep {
  if (!retried) return toolRanOk ? 'retry_with_nudge' : 'retry';
  return toolRanOk ? 'fallback' : 'fail';
}
