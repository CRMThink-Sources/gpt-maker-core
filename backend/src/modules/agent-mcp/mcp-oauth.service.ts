import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { auth, type AuthResult } from '@modelcontextprotocol/sdk/client/auth.js';
import { OAuthError, ServerError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type { Redis } from 'ioredis';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { DomainError } from '../../shared/http/api-exception.filter';
import type { GuardedFetch } from '../../shared/http/guarded-fetch';
import { REDIS } from '../../shared/redis/redis.module';
import { AgentMcpOAuthRepository } from './agent-mcp-oauth.repository';
import { AgentMcpRepository, type McpConnectionRow } from './agent-mcp.repository';
import { McpClientError, McpClientService } from './mcp-client.service';
import { DbOAuthProvider, hashState, isSecure } from './mcp-oauth.provider';
import { buildSnapshot, nextDisabledTools } from './mcp-tools';

/** Quanto antes do vencimento o token de acesso é renovado. */
const REFRESH_SKEW_MS = 60_000;
const LOCK_TTL_MS = 15_000;
const LOCK_WAIT_MS = 5_000;
/** Chamadas ao provedor: teto próprio, porque o `auth()` do SDK não passa sinal de cancelamento. */
const PROVIDER_TIMEOUT_MS = 10_000;
const RELEASE_LOCK =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0";

export type CallbackReason = 'connected' | 'denied' | 'invalid' | 'failed';
export interface CallbackResult {
  reason: CallbackReason;
  /** Origem que pode receber o `postMessage` da página de retorno; nula se não conferiu. */
  openerOrigin: string | null;
}

export const oauthUnavailable = () =>
  new DomainError(
    'MCP_OAUTH_UNAVAILABLE',
    'Não foi possível iniciar a autorização OAuth com esse servidor; confira se ele oferece OAuth com registro automático de cliente',
    HttpStatus.UNPROCESSABLE_ENTITY,
  );

/**
 * OAuth das conexões MCP de agente de motor interno (spec engine-mcp-oauth, design D8 a D10). O
 * SDK faz descoberta, registro dinâmico, PKCE e renovação; aqui ficam o estado no banco, a
 * validação do retorno do provedor e a trava que impede duas renovações simultâneas.
 */
@Injectable()
export class McpOAuthService {
  private readonly logger = new Logger(McpOAuthService.name);
  private readonly allowHttp: boolean;

  constructor(
    private readonly oauth: AgentMcpOAuthRepository,
    private readonly connections: AgentMcpRepository,
    private readonly client: McpClientService,
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
  ) {
    this.allowHttp = env.NODE_ENV === 'development';
  }

  get redirectUrl(): string {
    return `${this.env.API_PUBLIC_URL}/oauth/mcp/callback`;
  }

  /** `fetch` protegida que também recusa endereço do provedor que não seja `https`. */
  private readonly safeFetch: GuardedFetch = async (input, init) => {
    if (!isSecure(String(input), this.allowHttp)) throw new Error('endereço do provedor inseguro');
    const timeout = AbortSignal.timeout(PROVIDER_TIMEOUT_MS);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return this.client.fetch(input, { ...init, signal });
  };

  providerFor(row: McpConnectionRow, openerOrigin: string | null = null): DbOAuthProvider {
    return new DbOAuthProvider(this.oauth, {
      tenantId: row.tenantId,
      connectionId: row.id,
      redirectUrl: this.redirectUrl,
      openerOrigin,
    });
  }

  /** Só a origem de um frontend configurado recebe o aviso da janela de retorno. */
  openerFor(origin: string | null | undefined): string | null {
    return origin && this.env.FRONTEND_ORIGINS.includes(origin) ? origin : null;
  }

  /**
   * Inicia (ou reinicia) a autorização e devolve o endereço do provedor. Começa sem tokens, para
   * o SDK pedir consentimento de novo. A URL não é guardada.
   */
  async start(row: McpConnectionRow, origin: string | null | undefined): Promise<string> {
    await this.oauth.ensure(row.tenantId, row.id);
    const provider = this.providerFor(row, this.openerFor(origin));
    await provider.invalidateCredentials('tokens');
    let result: AuthResult;
    try {
      result = await auth(provider, { serverUrl: row.url, fetchFn: this.safeFetch });
    } catch (error) {
      this.logger.warn({ connectionId: row.id, kind: errorKind(error) }, 'OAuth MCP não iniciado');
      throw oauthUnavailable();
    }
    const url = provider.authorizationUrl;
    if (result !== 'REDIRECT' || !url || !isSecure(url.toString(), this.allowHttp)) {
      await this.oauth.clearFlow(row.tenantId, row.id);
      throw oauthUnavailable();
    }
    return url.toString();
  }

  /**
   * Retorno do provedor (rota pública, sem sessão): só age pelo `state`. O tenant, a conexão e a
   * origem do portal vêm da linha do fluxo, nunca da requisição. Nada do `code` vai a log.
   */
  async handleCallback(query: {
    state?: string;
    code?: string;
    error?: string;
  }): Promise<CallbackResult> {
    if (!query.state) return { reason: 'invalid', openerOrigin: null };
    const flow = await this.oauth.consumeState(hashState(query.state));
    if (!flow) return { reason: 'invalid', openerOrigin: null };
    const openerOrigin = this.openerFor(flow.openerOrigin);
    const connection = await this.connections.findById(flow.tenantId, flow.connectionId);
    if (!connection) return { reason: 'invalid', openerOrigin };

    const finish = async (reason: CallbackReason): Promise<CallbackResult> => {
      await this.oauth.clearFlow(flow.tenantId, flow.connectionId);
      return { reason, openerOrigin };
    };
    if (query.error) return finish('denied');
    if (!query.code) return finish('invalid');

    const provider = this.providerFor(connection, openerOrigin);
    try {
      const result = await auth(provider, {
        serverUrl: connection.url,
        authorizationCode: query.code,
        fetchFn: this.safeFetch,
      });
      if (result !== 'AUTHORIZED') return finish('failed');
    } catch (error) {
      this.logger.warn(
        { connectionId: connection.id, kind: errorKind(error) },
        'OAuth MCP recusado',
      );
      return finish('failed');
    }

    // Autorizado: lê as ferramentas, mantendo a escolha anterior (reautorização) e as novas inativas.
    try {
      const { tools, truncated } = buildSnapshot(
        await this.client.listTools({
          url: connection.url,
          urlType: connection.urlType,
          headers: {},
          authProvider: provider,
        }),
      );
      await this.connections.update(connection.tenantId, connection.agentId, connection.id, {
        status: 'CONNECTED',
        lastError: null,
        toolsSnapshot: tools,
        toolsTruncated: truncated,
        disabledTools: nextDisabledTools(connection.toolsSnapshot, connection.disabledTools, tools),
      });
      return finish('connected');
    } catch {
      await this.connections.update(connection.tenantId, connection.agentId, connection.id, {
        status: 'ERROR',
        lastError:
          'Autorizado, mas não foi possível ler as ferramentas do servidor; autorize de novo',
      });
      return finish('failed');
    }
  }

  /**
   * Garante token de acesso válido antes de usar a conexão (design D9). A renovação roda sob trava
   * por conexão: quem espera usa o token que o outro renovou. Provedor que recusa a renovação leva
   * a conexão a "precisa autorizar de novo"; falha de rede não muda o estado.
   */
  async ensureFresh(row: McpConnectionRow): Promise<void> {
    if (!(await this.isStale(row))) return;
    const key = `mcp:oauth:refresh:${row.id}`;
    const owner = randomUUID();
    const acquired = (await this.redis.set(key, owner, 'PX', LOCK_TTL_MS, 'NX')) === 'OK';
    if (!acquired) {
      const until = Date.now() + LOCK_WAIT_MS;
      while (Date.now() < until && (await this.redis.exists(key))) {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      // Se o outro não conseguiu renovar, não segue com token vencido.
      if (await this.isStale(row)) throw new McpClientError('UNREACHABLE', 'connect');
      return;
    }
    try {
      // Relê depois da trava: outro processo pode ter renovado enquanto esperávamos.
      if (!(await this.isStale(row))) return;
      const provider = this.providerFor(row);
      let result: AuthResult;
      try {
        result = await auth(provider, { serverUrl: row.url, fetchFn: this.safeFetch });
      } catch (error) {
        // O provedor respondeu e recusou (invalid_grant e afins): a autorização se perdeu.
        if (isOAuthRefusal(error)) {
          await this.oauth.clearFlow(row.tenantId, row.id);
          await this.markReauthRequired(row);
          throw new McpClientError('UNAUTHORIZED', 'connect');
        }
        throw new McpClientError('UNREACHABLE', 'connect');
      }
      if (result === 'AUTHORIZED') return;
      // O SDK não relança a recusa do provedor: apaga os tokens e começa um fluxo novo (REDIRECT).
      // Falha de rede ou 5xx deixa os tokens como estavam. O fluxo novo é descartado nos dois casos.
      await this.oauth.clearFlow(row.tenantId, row.id);
      const flow = await this.oauth.find(row.tenantId, row.id);
      const hasRefresh = !!flow?.tokensEncrypted && flow.tokensEncrypted.includes('refresh_token');
      if (!hasRefresh) {
        await this.markReauthRequired(row);
        throw new McpClientError('UNAUTHORIZED', 'connect');
      }
      throw new McpClientError('UNREACHABLE', 'connect');
    } finally {
      // Só apaga a trava se ainda for nossa (o TTL pode ter passado e outro processo a ter pegado).
      await this.redis.eval(RELEASE_LOCK, 1, key, owner).catch(() => undefined);
    }
  }

  private async isStale(row: McpConnectionRow): Promise<boolean> {
    const flow = await this.oauth.find(row.tenantId, row.id);
    if (!flow?.tokensEncrypted) return true;
    return !!flow.accessExpiresAt && flow.accessExpiresAt.getTime() - Date.now() < REFRESH_SKEW_MS;
  }

  /** A autorização se perdeu: some a oferta de ferramentas até o administrador autorizar de novo. */
  async markReauthRequired(row: McpConnectionRow): Promise<void> {
    await this.connections.update(row.tenantId, row.agentId, row.id, {
      status: 'REAUTH_REQUIRED',
      lastError: 'A autorização expirou ou foi revogada; autorize de novo',
    });
  }

  /** Descarta o fluxo em curso (verificador e `state`); o retorno que chegar depois é inválido. */
  async cancel(row: McpConnectionRow): Promise<void> {
    await this.oauth.clearFlow(row.tenantId, row.id);
  }

  /** Revoga o token no provedor, se ele oferecer; a falha não impede a remoção (design D10). */
  async revoke(row: McpConnectionRow): Promise<void> {
    try {
      const flow = await this.oauth.find(row.tenantId, row.id);
      if (!flow?.revocationEndpoint || !flow.tokensEncrypted) return;
      const tokens = JSON.parse(flow.tokensEncrypted) as {
        refresh_token?: string;
        access_token?: string;
      };
      const token = tokens.refresh_token ?? tokens.access_token;
      if (!token) return;
      const client = flow.clientInfoEncrypted
        ? (JSON.parse(flow.clientInfoEncrypted) as { client_id?: string })
        : {};
      await this.safeFetch(flow.revocationEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          token,
          ...(client.client_id && { client_id: client.client_id }),
        }).toString(),
        signal: AbortSignal.timeout(5000),
      });
    } catch (error) {
      this.logger.warn({ connectionId: row.id, kind: errorKind(error) }, 'revogação não concluída');
    }
  }

  async drop(row: McpConnectionRow): Promise<void> {
    await this.oauth.deleteByConnection(row.tenantId, row.id);
  }
}

/**
 * Erro de OAuth com resposta do provedor (`invalid_grant` e afins), a mesma distinção que o `auth()`
 * do SDK faz: `ServerError` e o que não é OAuth contam como falha de rede ou do servidor.
 */
function isOAuthRefusal(error: unknown): boolean {
  return error instanceof OAuthError && !(error instanceof ServerError);
}

function errorKind(error: unknown): string {
  return (error as { constructor?: { name?: string } } | undefined)?.constructor?.name ?? 'UNKNOWN';
}
