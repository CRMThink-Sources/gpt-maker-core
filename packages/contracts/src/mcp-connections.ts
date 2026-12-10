import { z } from 'zod';

/**
 * Transportes e autenticações aceitos (spec agent-mcp-connections e engine-mcp-oauth). `OAUTH` só
 * vale no agente de motor interno: quem recusa no agente com espelho no GPTMaker é o service
 * (design D14 de `mcp-no-motor-interno`), pois o schema não conhece o motor do agente.
 */
export const mcpUrlTypeSchema = z.enum(['SSE', 'STREAMABLEHTTP']);
export type McpUrlType = z.infer<typeof mcpUrlTypeSchema>;
export const mcpAuthTypeSchema = z.enum(['NO_OAUTH', 'HEADERS', 'OAUTH']);
export type McpAuthType = z.infer<typeof mcpAuthTypeSchema>;

export const MCP_MAX_HEADERS = 10;
export const MCP_HEADER_VALUE_MAX = 2000;

/** Nome de cabeçalho HTTP (token RFC 7230). */
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_|~-]+$/;

function ipv4Private(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

/** Host local ou de rede privada (literal; DNS não é resolvido aqui, design D6). */
export function isLocalOrPrivateHost(rawHost: string): boolean {
  // Ponto final (`localhost.`) é o mesmo host.
  const host = rawHost
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host.includes(':')) {
    return (
      host === '::1' ||
      host === '::' ||
      host.startsWith('::ffff:') || // IPv4 mapeado em IPv6: não tenta interpretar
      /^f[cd]/.test(host) ||
      /^fe[89ab]/.test(host)
    );
  }
  // Forma numérica que não é um IPv4 canônico (`127.1`, `0x7f.0.0.1`, `2130706433`): recusa.
  if (/^[0-9a-fx.]+$/.test(host) && /^(0x|\d)/.test(host)) {
    return !/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || ipv4Private(host);
  }
  return false;
}

/** Nomes de parâmetro de consulta que costumam carregar credencial. */
const SECRET_QUERY =
  /(?:^|&)[^=&]*(?:token|secret|passw|pwd|api[-_]?key|apikey|access[-_]?key|auth|signature|credential)[^=&]*=/i;

/** `https` obrigatório e sem host local/privado; `allowHttp` (desenvolvimento) libera os dois. */
export function mcpUrlProblem(value: string, allowHttp = false): string | null {
  // Barra invertida, espaço e controle fazem parsers diferentes lerem hosts diferentes.
  // eslint-disable-next-line no-control-regex
  if (/[\s\\\u0000-\u001f\u007f]/.test(value)) return 'URL inválida';
  // Sem `URL` global: o pacote não depende de lib DOM/Node.
  const m =
    /^([a-z][a-z0-9+.-]*):\/\/(?:[^/?#@]*@)?(\[[^\]]+\]|[^/?#:]+)(?::\d+)?(?:[/?#]|$)/i.exec(value);
  if (!m || !m[1] || !m[2]) return 'URL inválida';
  // A URL fica em texto puro e volta na listagem: credencial só por cabeçalho (cifrado).
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(value)) {
    return 'A URL não pode conter usuário e senha; use um cabeçalho de autenticação';
  }
  if (SECRET_QUERY.test(value.split('#')[0]?.split('?')[1] ?? '')) {
    return 'A URL não pode conter token ou chave; use um cabeçalho de autenticação';
  }
  const protocol = m[1].toLowerCase();
  if (protocol !== 'https' && !(allowHttp && protocol === 'http')) {
    return 'A URL do servidor MCP deve usar https';
  }
  if (!allowHttp && isLocalOrPrivateHost(m[2])) {
    return 'A URL não pode apontar para endereço local ou de rede privada';
  }
  return null;
}

export const mcpHeaderInputSchema = z.object({
  name: z.string().trim().min(1).max(100).regex(HEADER_NAME, 'Nome de cabeçalho inválido'),
  /** Na edição, ausente/vazio mantém o valor atual do cabeçalho de mesmo nome. */
  value: z.string().max(MCP_HEADER_VALUE_MAX).optional(),
});
export type McpHeaderInput = z.infer<typeof mcpHeaderInputSchema>;

/** `allowHttp` = ambiente de desenvolvimento. */
export function mcpConnectionInputSchemaFor(allowHttp: boolean) {
  return z
    .object({
      name: z.string().trim().min(1).max(100),
      description: z.string().trim().min(1).max(1000),
      url: z.string().trim().min(1).max(2000),
      urlType: mcpUrlTypeSchema,
      authType: mcpAuthTypeSchema,
      headers: z.array(mcpHeaderInputSchema).max(MCP_MAX_HEADERS).default([]),
    })
    .superRefine((v, ctx) => {
      const problem = mcpUrlProblem(v.url, allowHttp);
      if (problem) ctx.addIssue({ code: 'custom', path: ['url'], message: problem });
      if (v.authType === 'NO_OAUTH' && v.headers.length > 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['headers'],
          message: 'Cabeçalhos exigem autenticação por cabeçalho',
        });
      }
      if (v.authType === 'OAUTH' && v.headers.length > 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['headers'],
          message: 'A autenticação OAuth não usa cabeçalhos',
        });
      }
      const seen = new Set<string>();
      for (const [i, h] of v.headers.entries()) {
        const key = h.name.toLowerCase();
        if (seen.has(key)) {
          ctx.addIssue({
            code: 'custom',
            path: ['headers', i, 'name'],
            message: 'Cabeçalho repetido',
          });
        }
        seen.add(key);
      }
    });
}
export type McpConnectionInput = z.output<ReturnType<typeof mcpConnectionInputSchemaFor>>;

/** `pending_auth` aguarda o usuário autorizar; `reauth_required` perdeu a autorização (OAuth). */
export const mcpConnectionStatusSchema = z.enum([
  'connected',
  'error',
  'pending_auth',
  'reauth_required',
]);
export type McpConnectionStatus = z.infer<typeof mcpConnectionStatusSchema>;

/** Resposta da API: só os nomes dos cabeçalhos, nunca os valores. */
export interface McpConnectionView {
  id: string;
  name: string;
  description: string;
  url: string;
  urlType: McpUrlType;
  authType: McpAuthType;
  headerNames: string[];
  status: McpConnectionStatus;
  lastError: string | null;
  /**
   * Endereço de autorização do provedor, só nas respostas que iniciam a autorização (cadastro e
   * "Autorizar"); nunca é guardado nem volta na listagem.
   */
  authorizationUrl: string | null;
  /** O servidor expôs mais ferramentas do que o limite e as excedentes foram descartadas. */
  toolsTruncated: boolean;
  createdAt: string;
}

export interface McpToolView {
  /** No agente de motor interno é o próprio nome da ferramenta (único na conexão). */
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  /** Ferramenta deixada inativa por limite (esquema de entrada grande demais). */
  notice: 'schema_too_large' | null;
}

export const mcpToolToggleSchema = z.object({ active: z.boolean() });
export type McpToolToggle = z.infer<typeof mcpToolToggleSchema>;
