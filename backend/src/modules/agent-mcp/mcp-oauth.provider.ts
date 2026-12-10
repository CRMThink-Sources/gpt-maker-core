import { createHash, randomBytes } from 'node:crypto';
import type {
  OAuthClientProvider,
  OAuthDiscoveryState,
} from '@modelcontextprotocol/sdk/client/auth.js';
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import type { AgentMcpOAuthRepository } from './agent-mcp-oauth.repository';

/** Validade da autorização em curso (spec engine-mcp-oauth). */
export const OAUTH_STATE_TTL_MS = 30 * 60 * 1000;

export const hashState = (state: string): string =>
  createHash('sha256').update(state).digest('hex');

export interface OAuthContext {
  tenantId: string;
  connectionId: string;
  /** `${API_PUBLIC_URL}/oauth/mcp/callback`, fixo por ambiente. */
  redirectUrl: string;
  /** Origem do portal que iniciou a autorização (destino do `postMessage`); nula se não conferiu. */
  openerOrigin?: string | null;
  now?: () => Date;
}

const safeParse = <T>(text: string | null): T | undefined => {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
};

/**
 * `OAuthClientProvider` do SDK sobre `agent_mcp_oauth` (design D8): cliente registrado, tokens e
 * verificador PKCE ficam cifrados no banco; o `state` é aleatório (32 bytes), guardado só como
 * hash. A URL de autorização não é guardada: o SDK a entrega em `redirectToAuthorization` e o
 * chamador a devolve ao portal.
 */
export class DbOAuthProvider implements OAuthClientProvider {
  /** Preenchida pelo SDK quando o fluxo precisa de consentimento do usuário. */
  authorizationUrl: URL | null = null;

  constructor(
    private readonly repo: AgentMcpOAuthRepository,
    private readonly ctx: OAuthContext,
  ) {}

  private now(): Date {
    return (this.ctx.now ?? (() => new Date()))();
  }

  get redirectUrl(): string {
    return this.ctx.redirectUrl;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'GPTThink',
      redirect_uris: [this.ctx.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      // Cliente público com PKCE; se o provedor devolver segredo no registro, o SDK o usa.
      token_endpoint_auth_method: 'none',
    };
  }

  async state(): Promise<string> {
    const state = randomBytes(32).toString('base64url');
    await this.repo.patch(this.ctx.tenantId, this.ctx.connectionId, {
      stateHash: hashState(state),
      stateExpiresAt: new Date(this.now().getTime() + OAUTH_STATE_TTL_MS),
      consumed: false,
      openerOrigin: this.ctx.openerOrigin ?? null,
    });
    return state;
  }

  private row() {
    return this.repo.find(this.ctx.tenantId, this.ctx.connectionId);
  }

  async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
    return safeParse<OAuthClientInformationMixed>((await this.row())?.clientInfoEncrypted ?? null);
  }

  async saveClientInformation(info: OAuthClientInformationMixed): Promise<void> {
    await this.repo.patch(this.ctx.tenantId, this.ctx.connectionId, {
      clientInfoEncrypted: JSON.stringify(info),
    });
  }

  async tokens(): Promise<OAuthTokens | undefined> {
    return safeParse<OAuthTokens>((await this.row())?.tokensEncrypted ?? null);
  }

  async saveTokens(tokens: OAuthTokens): Promise<void> {
    await this.repo.patch(this.ctx.tenantId, this.ctx.connectionId, {
      tokensEncrypted: JSON.stringify(tokens),
      accessExpiresAt:
        typeof tokens.expires_in === 'number'
          ? new Date(this.now().getTime() + tokens.expires_in * 1000)
          : null,
    });
  }

  redirectToAuthorization(url: URL): void {
    this.authorizationUrl = url;
  }

  async saveCodeVerifier(verifier: string): Promise<void> {
    await this.repo.patch(this.ctx.tenantId, this.ctx.connectionId, {
      codeVerifierEncrypted: verifier,
    });
  }

  async codeVerifier(): Promise<string> {
    const verifier = (await this.row())?.codeVerifierEncrypted;
    if (!verifier) throw new Error('verificador PKCE ausente');
    return verifier;
  }

  async invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery') {
    const patch: Parameters<AgentMcpOAuthRepository['patch']>[2] = {};
    if (scope === 'all' || scope === 'tokens') {
      patch.tokensEncrypted = null;
      patch.accessExpiresAt = null;
    }
    if (scope === 'all' || scope === 'client') patch.clientInfoEncrypted = null;
    if (scope === 'all' || scope === 'verifier') patch.codeVerifierEncrypted = null;
    if (Object.keys(patch).length > 0) {
      await this.repo.patch(this.ctx.tenantId, this.ctx.connectionId, patch);
    }
  }

  /** Guarda o endereço de revogação do provedor, se for `https`, para usar ao remover a conexão. */
  async saveDiscoveryState(state: OAuthDiscoveryState): Promise<void> {
    const endpoint = (
      state.authorizationServerMetadata as { revocation_endpoint?: string } | undefined
    )?.revocation_endpoint;
    if (endpoint && isSecure(endpoint)) {
      await this.repo.patch(this.ctx.tenantId, this.ctx.connectionId, {
        revocationEndpoint: endpoint,
      });
    }
  }
}

export function isSecure(url: string, allowHttp = false): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'https:' || (allowHttp && protocol === 'http:');
  } catch {
    return false;
  }
}
