import type { McpToolSnapshot } from '../../shared/database/schema/index';

/** Limites das ferramentas de um servidor MCP do cliente (spec engine-mcp-connections, design D13). */
export const MCP_MAX_TOOLS_PER_CONNECTION = 50;
export const MCP_MAX_ACTIVE_TOOLS_PER_AGENT = 100;
export const MCP_DESCRIPTION_MAX = 1024;
export const MCP_INPUT_SCHEMA_MAX = 8 * 1024;

/** Ferramenta como o SDK a devolve; só o que o ThinkFlow lê. */
export interface RawMcpTool {
  name: string;
  description?: string | undefined;
  inputSchema?: unknown;
}

const EMPTY_SCHEMA = { type: 'object', properties: {} } as const;

/**
 * Snapshot das ferramentas lidas do servidor, com os limites aplicados: nome repetido ou vazio é
 * descartado, só as primeiras 50 entram (`truncated` avisa o corte), a descrição é cortada em 1 KB
 * e a ferramenta cujo esquema passa de 8 KB entra sem esquema e sinalizada (fica inativa; o esquema
 * não é guardado, senão o limite não serviria para nada).
 */
export function buildSnapshot(raw: RawMcpTool[]): { tools: McpToolSnapshot[]; truncated: boolean } {
  const seen = new Set<string>();
  const unique: RawMcpTool[] = [];
  for (const tool of raw) {
    const name = typeof tool.name === 'string' ? tool.name.trim() : '';
    if (!name || seen.has(name)) continue;
    seen.add(name);
    unique.push({ ...tool, name });
  }
  const truncated = unique.length > MCP_MAX_TOOLS_PER_CONNECTION;
  const tools = unique.slice(0, MCP_MAX_TOOLS_PER_CONNECTION).map((tool): McpToolSnapshot => {
    const description = tool.description?.trim()
      ? tool.description.trim().slice(0, MCP_DESCRIPTION_MAX)
      : null;
    const schema = isRecord(tool.inputSchema) ? tool.inputSchema : EMPTY_SCHEMA;
    const tooLarge = JSON.stringify(schema).length > MCP_INPUT_SCHEMA_MAX;
    return {
      name: tool.name,
      description,
      inputSchema: tooLarge ? { ...EMPTY_SCHEMA } : { ...schema },
      notice: tooLarge ? 'schema_too_large' : null,
    };
  });
  return { tools, truncated };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Ferramentas desativadas depois de uma nova leitura (design D2): as que o administrador já tinha
 * desativado continuam; as novas entram inativas; as que sumiram saem; a sinalizada por limite fica
 * sempre inativa.
 */
export function nextDisabledTools(
  previous: McpToolSnapshot[],
  previousDisabled: string[],
  next: McpToolSnapshot[],
): string[] {
  const known = new Set(previous.map((tool) => tool.name));
  const wasDisabled = new Set(previousDisabled);
  return next
    .filter(
      (tool) =>
        !known.has(tool.name) || wasDisabled.has(tool.name) || tool.notice === 'schema_too_large',
    )
    .map((tool) => tool.name);
}
