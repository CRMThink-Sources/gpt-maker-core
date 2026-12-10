import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import {
  createGuardedFetch,
  isBlockedAddressError,
  type GuardedFetch,
} from '../../shared/http/guarded-fetch';
import type { RawMcpTool } from './mcp-tools';

export const MCP_CLIENT_OPTIONS = Symbol('MCP_CLIENT_OPTIONS');

export interface McpClientOptions {
  /** Saída de rede; o padrão bloqueia rede interna (design D4). */
  fetch: GuardedFetch;
  /** Tempo máximo de uma operação inteira (conectar, `initialize` e a chamada). */
  timeoutMs: number;
}

const DEFAULTS: McpClientOptions = { fetch: createGuardedFetch(), timeoutMs: 20_000 };

/** Onde e como conectar (cabeçalhos já decifrados; nunca vão para log nem para o modelo). */
export interface McpTarget {
  url: string;
  urlType: 'SSE' | 'STREAMABLEHTTP';
  headers: Record<string, string>;
  /** OAuth conduzido pelo ThinkFlow (spec engine-mcp-oauth). */
  authProvider?: OAuthClientProvider;
}

export type McpClientErrorKind =
  'BLOCKED' | 'UNAUTHORIZED' | 'TIMEOUT' | 'UNREACHABLE' | 'PROTOCOL';

/**
 * Erro do cliente MCP só com a categoria e a etapa: a mensagem original do SDK pode repetir URL,
 * cabeçalhos e corpo da resposta, então nunca é propagada (design D11).
 */
export class McpClientError extends Error {
  constructor(
    readonly kind: McpClientErrorKind,
    readonly operation: 'connect' | 'tools' | 'call',
    readonly status?: number,
  ) {
    super(`MCP ${operation}: ${kind}${status ? ` (HTTP ${status})` : ''}`);
  }
}

export interface McpCallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

type CallResult = Awaited<ReturnType<Client['callTool']>>;

/**
 * Cliente MCP do ThinkFlow para os agentes de motor interno (spec engine-mcp-connections, design
 * D3): sem estado, abre a conexão, faz uma operação e fecha. Toda requisição ao servidor do cliente
 * passa pela `fetch` protegida.
 */
@Injectable()
export class McpClientService {
  private readonly logger = new Logger(McpClientService.name);
  private readonly options: McpClientOptions;

  constructor(@Optional() @Inject(MCP_CLIENT_OPTIONS) options?: Partial<McpClientOptions>) {
    this.options = { ...DEFAULTS, ...options };
  }

  /** A `fetch` protegida, para o OAuth falar com o servidor do cliente pela mesma defesa. */
  get fetch(): GuardedFetch {
    return this.options.fetch;
  }

  /** Todas as ferramentas do servidor (segue a paginação, até um teto de páginas). */
  async listTools(target: McpTarget, call: McpCallOptions = {}): Promise<RawMcpTool[]> {
    return this.withClient(target, 'tools', call, async (client, requestOptions) => {
      const tools: RawMcpTool[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 10; page++) {
        const result = await client.listTools(cursor ? { cursor } : undefined, requestOptions);
        tools.push(...result.tools);
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      return tools;
    });
  }

  async callTool(
    target: McpTarget,
    name: string,
    args: Record<string, unknown>,
    call: McpCallOptions = {},
  ): Promise<CallResult> {
    return this.withClient(target, 'call', call, (client, requestOptions) =>
      client.callTool({ name, arguments: args }, undefined, requestOptions),
    );
  }

  private async withClient<T>(
    target: McpTarget,
    operation: McpClientError['operation'],
    call: McpCallOptions,
    work: (client: Client, requestOptions: { signal: AbortSignal; timeout: number }) => Promise<T>,
  ): Promise<T> {
    const timeout = call.timeoutMs ?? this.options.timeoutMs;
    const timer = AbortSignal.timeout(timeout);
    const signal = call.signal ? AbortSignal.any([call.signal, timer]) : timer;
    const client = new Client({ name: 'gptthink', version: '1.0.0' });
    try {
      const requestOptions = { signal, timeout };
      await client.connect(this.transportFor(target), requestOptions);
      return await work(client, requestOptions);
    } catch (error) {
      const failure = classify(error, operation, signal);
      // Só a categoria e a etapa: nada de URL, cabeçalho nem corpo.
      this.logger.debug({ kind: failure.kind, operation: failure.operation }, 'cliente MCP falhou');
      throw failure;
    } finally {
      await client.close().catch(() => undefined);
    }
  }

  private transportFor(target: McpTarget): Transport {
    const url = new URL(target.url);
    const requestInit = { headers: cleanHeaders(target.headers) };
    const common = {
      fetch: this.options.fetch,
      requestInit,
      ...(target.authProvider && { authProvider: target.authProvider }),
    };
    return target.urlType === 'SSE'
      ? new SSEClientTransport(url, common)
      : new StreamableHTTPClientTransport(url, common);
  }
}

/** Quebra de linha no valor abriria a porta para injetar outro cabeçalho. */
function cleanHeaders(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name, value.replace(/[\r\n]+/g, ' ')]),
  );
}

function classify(
  error: unknown,
  operation: McpClientError['operation'],
  signal: AbortSignal,
): McpClientError {
  if (error instanceof McpClientError) return error;
  if (signal.aborted) return new McpClientError('TIMEOUT', operation);
  for (let current: unknown = error, depth = 0; current && depth < 5; depth++) {
    if (isBlockedAddressError(current)) return new McpClientError('BLOCKED', operation);
    current = (current as { cause?: unknown }).cause;
  }
  const status = httpStatusOf(error);
  if (status === 401 || status === 403 || (error as Error)?.name === 'UnauthorizedError') {
    return new McpClientError('UNAUTHORIZED', operation, status);
  }
  if (status !== undefined && status >= 500)
    return new McpClientError('UNREACHABLE', operation, status);
  if (status !== undefined) return new McpClientError('PROTOCOL', operation, status);
  const code = (error as { code?: unknown } | undefined)?.code;
  // Código numérico do JSON-RPC (resposta que o servidor entendeu e recusou) é de protocolo.
  if (typeof code === 'number') return new McpClientError('PROTOCOL', operation);
  return new McpClientError('UNREACHABLE', operation);
}

function httpStatusOf(error: unknown): number | undefined {
  const code = (error as { code?: unknown } | undefined)?.code;
  return typeof code === 'number' && code >= 100 && code < 600 ? code : undefined;
}
