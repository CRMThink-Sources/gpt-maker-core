/** Resultado de texto que volta ao modelo (spec engine-mcp-connections, design D6). */
export const MCP_RESULT_MAX_CHARS = 16 * 1024;

export interface McpToolOutput {
  content?: unknown;
  structuredContent?: unknown;
  isError?: unknown;
  /** O SDK também devolve o formato antigo (`toolResult`); só os campos acima interessam. */
  [key: string]: unknown;
}

const CUT = '\n[resposta cortada: havia mais conteúdo]';
const OMITTED = (count: number) =>
  `[${count} conteúdo(s) que não são texto foram omitidos: o agente só recebe texto]`;

/**
 * Converte o retorno da ferramenta no texto para o modelo: blocos de texto unidos; sem texto, o
 * conteúdo estruturado em JSON; imagens e demais tipos são omitidos com um aviso. O corte em
 * 16 KB avisa que havia mais. `isError` não é tratado aqui: quem chama decide o texto neutro.
 */
export function mcpResultToText(output: McpToolOutput): string {
  const blocks = Array.isArray(output.content) ? (output.content as unknown[]) : [];
  const texts: string[] = [];
  let omitted = 0;
  for (const block of blocks) {
    if (isTextBlock(block)) {
      if (block.text.trim()) texts.push(block.text);
    } else {
      omitted++;
    }
  }
  let text = texts.join('\n');
  if (!text && output.structuredContent !== undefined && output.structuredContent !== null) {
    text = safeJson(output.structuredContent);
  }
  if (omitted > 0) text = text ? `${text}\n${OMITTED(omitted)}` : OMITTED(omitted);
  if (!text.trim()) return 'A ferramenta respondeu sem conteúdo.';
  return text.length > MCP_RESULT_MAX_CHARS ? `${text.slice(0, MCP_RESULT_MAX_CHARS)}${CUT}` : text;
}

function isTextBlock(block: unknown): block is { type: 'text'; text: string } {
  return (
    typeof block === 'object' &&
    block !== null &&
    (block as { type?: unknown }).type === 'text' &&
    typeof (block as { text?: unknown }).text === 'string'
  );
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
}
