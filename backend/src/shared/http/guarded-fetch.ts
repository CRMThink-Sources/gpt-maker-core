import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { Readable } from 'node:stream';
import { isBlockedAddress } from './blocked-address';

/**
 * Saída de rede para endereços escolhidos pelo cliente (design D4 de `mcp-no-motor-interno`; antes
 * só a chamada de API das intenções). Fica em `shared` porque mais de um módulo precisa da mesma
 * defesa: cada IP resolvido é validado **no momento da conexão** e a conexão é feita nesse mesmo IP
 * (fecha o DNS rebinding); endereço literal, que não passa pelo `lookup`, é conferido antes.
 */

/** Erro de destino proibido. O código é o mesmo que o `lookup` devolve ao `node:http`. */
export class BlockedAddressError extends Error {
  readonly code = 'BLOCKED_ADDRESS';
  constructor() {
    super('destino não permitido');
  }
}

export const isBlockedAddressError = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | undefined)?.code === 'BLOCKED_ADDRESS';

/** `lookup` que valida cada endereço resolvido e conecta no mesmo endereço validado. */
export function createGuardedLookup(isBlocked: (address: string) => boolean): LookupFunction {
  return (hostname, lookupOptions, callback) => {
    dnsLookup(hostname, { all: true, verbatim: true }).then(
      (addresses) => {
        if (!addresses.length || addresses.some(({ address }) => isBlocked(address))) {
          callback(new BlockedAddressError(), '', 0);
          return;
        }
        if (lookupOptions.all) {
          (callback as unknown as (e: null, a: typeof addresses) => void)(null, addresses);
        } else {
          callback(null, addresses[0]!.address, addresses[0]!.family);
        }
      },
      (error: NodeJS.ErrnoException) => callback(error, '', 0),
    );
  };
}

/** Protocolo http(s) e, se o host é um IP literal, que ele não seja proibido. */
export function assertAllowedUrl(url: URL, isBlocked: (address: string) => boolean): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new BlockedAddressError();
  const literal = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(literal) && isBlocked(literal)) throw new BlockedAddressError();
}

export type GuardedFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface GuardedFetchOptions {
  isBlocked?: (address: string) => boolean;
  maxRedirects?: number;
  userAgent?: string;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const NO_BODY = new Set([101, 204, 205, 304]);
/** Cabeçalhos que seguem para outra origem num redirecionamento (nenhum credencial). */
const SAFE_ON_REDIRECT = new Set(['accept', 'content-type', 'user-agent', 'accept-encoding']);

/**
 * `fetch` para o cliente MCP e para o OAuth (spec engine-mcp-connections, "Destino da conexão").
 * O corpo da resposta vem em fluxo (o SSE precisa); tempo e cancelamento são do `AbortSignal` de
 * quem chama. Redirecionamento é seguido a mão, com limite, revalidado a cada salto, e para outra
 * origem só vai sem cabeçalhos de credencial e só para `GET`/`HEAD`.
 */
export function createGuardedFetch(options: GuardedFetchOptions = {}): GuardedFetch {
  const isBlocked = options.isBlocked ?? isBlockedAddress;
  const maxRedirects = options.maxRedirects ?? 3;
  const userAgent = options.userAgent ?? 'GPTThink-MCP/1.0';
  const lookup = createGuardedLookup(isBlocked);

  return async (input, init = {}) => {
    let url = new URL(input);
    let method = (init.method ?? 'GET').toUpperCase();
    let body = toBody(init.body);
    const headers = new Headers(init.headers);
    if (!headers.has('user-agent')) headers.set('user-agent', userAgent);
    // Sem compressão: o `node:http` não descomprime e o corpo é lido em fluxo.
    headers.set('accept-encoding', 'identity');
    const signal = init.signal ?? undefined;

    for (let hop = 0; ; hop++) {
      assertAllowedUrl(url, isBlocked);
      const response = await send(url, method, headers, body, signal, lookup);
      const location = response.headers.get('location');
      if (init.redirect === 'manual' || !REDIRECTS.has(response.status) || !location) {
        return response;
      }
      await response.body?.cancel().catch(() => undefined);
      if (hop >= maxRedirects) throw new Error('redirecionamentos demais');
      const next = new URL(location, url);
      if (next.origin !== url.origin) {
        if (method !== 'GET' && method !== 'HEAD') throw new Error('redirecionamento recusado');
        for (const name of [...headers.keys()])
          if (!SAFE_ON_REDIRECT.has(name)) headers.delete(name);
      }
      if (response.status !== 307 && response.status !== 308 && method === 'POST') {
        method = 'GET';
        body = undefined;
        headers.delete('content-type');
      }
      url = next;
    }
  };
}

function toBody(body: RequestInit['body']): Buffer | undefined {
  if (body === undefined || body === null) return undefined;
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof Uint8Array) return Buffer.from(body);
  // O SDK do MCP manda a troca de `code` e a renovação de token como `URLSearchParams`.
  if (body instanceof URLSearchParams) return Buffer.from(body.toString(), 'utf8');
  throw new TypeError('corpo de requisição não suportado');
}

function send(
  url: URL,
  method: string,
  headers: Headers,
  body: Buffer | undefined,
  signal: AbortSignal | undefined,
  lookup: LookupFunction,
): Promise<Response> {
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise<Response>((resolve, reject) => {
    const outgoing: Record<string, string> = {};
    headers.forEach((value, name) => {
      outgoing[name] = value;
    });
    if (body !== undefined) outgoing['content-length'] = String(body.length);
    const req = transport.request(
      url,
      { method, headers: outgoing, lookup, agent: false, ...(signal && { signal }) },
      (res) => {
        const responseHeaders = new Headers();
        for (let i = 0; i + 1 < res.rawHeaders.length; i += 2) {
          responseHeaders.append(res.rawHeaders[i]!, res.rawHeaders[i + 1]!);
        }
        const status = res.statusCode ?? 0;
        const stream = NO_BODY.has(status) ? null : (Readable.toWeb(res) as ReadableStream);
        if (!stream) res.resume();
        resolve(
          new Response(stream, {
            status,
            statusText: res.statusMessage ?? '',
            headers: responseHeaders,
          }),
        );
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}
