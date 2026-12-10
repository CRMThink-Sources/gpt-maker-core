import { HttpStatus } from '@nestjs/common';
import type { McpConnectionInput, McpConnectionView } from '@gptmaker/contracts';
import { DomainError } from '../../shared/http/api-exception.filter';
import type { McpConnectionRow } from './agent-mcp.repository';

export type Headers = Record<string, string>;

export const notFound = () =>
  new DomainError('MCP_CONNECTION_NOT_FOUND', 'Conexão MCP não encontrada', HttpStatus.NOT_FOUND);

const STATUS: Record<McpConnectionRow['status'], McpConnectionView['status']> = {
  CONNECTED: 'connected',
  ERROR: 'error',
  PENDING_AUTH: 'pending_auth',
  REAUTH_REQUIRED: 'reauth_required',
};

export function headersOf(row: McpConnectionRow): Headers {
  if (!row.headersEncrypted) return {};
  try {
    const parsed: unknown = JSON.parse(row.headersEncrypted);
    return parsed && typeof parsed === 'object' ? (parsed as Headers) : {};
  } catch {
    return {};
  }
}

/** `authorizationUrl` só vem nas respostas que iniciam a autorização (nunca é guardado). */
export function toView(
  row: McpConnectionRow,
  authorizationUrl: string | null = null,
): McpConnectionView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    url: row.url,
    urlType: row.urlType,
    authType: row.authType,
    // Só os nomes: o valor é segredo e nunca sai daqui.
    headerNames: Object.keys(headersOf(row)),
    status: STATUS[row.status],
    lastError: row.lastError,
    authorizationUrl,
    toolsTruncated: row.toolsTruncated,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Cabeçalhos sem valor mantêm o atual, de mesmo nome (edição); na criação, são obrigatórios. */
export function resolveHeaders(input: McpConnectionInput, current: Headers): Headers {
  const byLower = new Map(Object.entries(current).map(([k, v]) => [k.toLowerCase(), v]));
  const out: Headers = {};
  for (const header of input.headers) {
    const value = header.value?.trim() ? header.value : byLower.get(header.name.toLowerCase());
    if (value === undefined) {
      throw new DomainError(
        'MCP_HEADER_VALUE_REQUIRED',
        `Informe o valor do cabeçalho ${header.name}`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    out[header.name] = value;
  }
  return out;
}
