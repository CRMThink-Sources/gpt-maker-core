/**
 * Consulta à base de conhecimento com contexto (spec internal-engine, design D1): respostas curtas
 * ("Londrina", "R$ 3.000") sozinhas quase nunca se parecem com um trecho; somadas à última pergunta
 * do agente ganham assunto. Mensagem longa já traz o assunto e misturar contexto diluiria o vetor.
 */
export const SHORT_MESSAGE_CHARS = 60;
export const CONTEXT_CHARS = 300;

export function buildKnowledgeQuery(customerText: string, lastAgentMessage: string | null): string {
  const text = customerText.trim();
  const previous = lastAgentMessage?.trim();
  if (!text || !previous || text.length > SHORT_MESSAGE_CHARS) return text;
  // Não deixa meio par substituto (emoji) no fim: corta antes dele.
  let end = CONTEXT_CHARS;
  if (previous.length > end) {
    const last = previous.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  }
  return `${previous.slice(0, end).trim()}\n${text}`;
}
