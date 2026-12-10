import { createHash } from 'node:crypto';

/** Limite comum dos provedores de modelo para o nome de uma ferramenta: `^[a-zA-Z0-9_-]{1,64}$`. */
export const MCP_NAME_MAX = 64;
const CONNECTION_SLUG_MAX = 16;
const TOOL_SLUG_MAX = 36;
const HASH = 6;

function slug(text: string, max: number): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, max)
    .replace(/_+$/, '');
}

/**
 * Nome da ferramenta MCP para o modelo (design D5): `mcp_<conexão>_<ferramenta>`, só `[a-z0-9_]`,
 * até 64 caracteres. Em colisão (com outra ferramenta MCP ou com `taken`, os nomes de intenção e de
 * CRM do mesmo agente) entra um sufixo curto derivado do id da conexão e do nome original, e o
 * nome escolhido é registrado em `taken`. Só serve para o modelo escolher: a execução resolve o
 * nome entre as ferramentas do próprio agente, nunca decompõe o texto.
 */
export function mcpToolName(
  connection: { id: string; name: string },
  toolName: string,
  taken: Set<string>,
): string {
  const base = `mcp_${slug(connection.name, CONNECTION_SLUG_MAX) || 'servidor'}_${
    slug(toolName, TOOL_SLUG_MAX) || 'ferramenta'
  }`;
  let name = base;
  for (let attempt = 0; taken.has(name); attempt++) {
    const hash = createHash('sha1')
      .update(`${connection.id}:${toolName}:${attempt}`)
      .digest('hex')
      .slice(0, HASH);
    name = `${base.slice(0, MCP_NAME_MAX - HASH - 1)}_${hash}`;
  }
  taken.add(name);
  return name;
}
