import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { INTENTION_PLACEHOLDER, type IntentionFieldType } from '@gptmaker/contracts';
import { fieldCipher } from '../../shared/crypto/field-cipher';
import { isBlockedAddress } from '../../shared/http/blocked-address';
import type { agentIntention } from '../../shared/database/schema/index';

type IntentionRow = typeof agentIntention.$inferSelect;

export const API_CALLER_OPTIONS = Symbol('API_CALLER_OPTIONS');

export interface ApiCallerOptions {
  /** Endereço que não pode ser atingido; o padrão bloqueia rede interna (design D5). */
  isBlocked: (address: string) => boolean;
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
}

const DEFAULTS: ApiCallerOptions = {
  isBlocked: isBlockedAddress,
  timeoutMs: 10_000,
  maxBytes: 64 * 1024,
  maxRedirects: 3,
};

export type ApiCallErrorKind =
  'BLOCKED' | 'INVALID_URL' | 'TIMEOUT' | 'NETWORK' | 'TOO_MANY_REDIRECTS' | 'HTTP_ERROR';

/** Erro da chamada de API do cliente. Nunca carrega URL, cabeçalho nem corpo (spec agent-engine-tools). */
export class ApiCallError extends Error {
  constructor(
    readonly kind: ApiCallErrorKind,
    readonly status?: number,
  ) {
    super(`chamada de API da intenção falhou: ${kind}${status ? ` (HTTP ${status})` : ''}`);
  }
}

export interface ApiCallResult {
  status: number;
  /** Corpo da resposta, já truncado em `maxBytes`. */
  body: string;
  truncated: boolean;
}

interface RawResponse {
  status: number;
  location: string | null;
  body: string;
  truncated: boolean;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * Chama a API do cliente de uma intenção `WEBHOOK` pelo motor interno (spec agent-engine-tools,
 * design D5). O servidor passa a chamar uma URL escolhida pelo cliente, então: cada endereço
 * resolvido é validado **no momento da conexão** (não só antes: isso fecha o DNS rebinding),
 * redirecionamento é seguido a mão, com limite, revalidado e sem repassar cabeçalhos a outro
 * destino, e tempo e tamanho da resposta têm teto. Nada do pedido ou da resposta vai para log.
 */
@Injectable()
export class ApiIntentionCaller {
  private readonly logger = new Logger(ApiIntentionCaller.name);
  private readonly options: ApiCallerOptions;

  constructor(@Optional() @Inject(API_CALLER_OPTIONS) options?: Partial<ApiCallerOptions>) {
    this.options = { ...DEFAULTS, ...options };
  }

  async call(intention: IntentionRow, fields: Record<string, string>): Promise<ApiCallResult> {
    const started = Date.now();
    const signal = AbortSignal.timeout(this.options.timeoutMs);
    let host = '';
    let method: 'GET' | 'POST' = intention.httpMethod;
    try {
      const request = this.build(intention, fields);
      let url = request.url;
      let headers = request.headers;
      let body = request.body;
      host = url.host;
      for (let hop = 0; ; hop++) {
        this.assertAllowedUrl(url);
        const response = await this.send(url, method, headers, body, signal);
        if (REDIRECTS.has(response.status) && response.location) {
          if (hop >= this.options.maxRedirects) throw new ApiCallError('TOO_MANY_REDIRECTS');
          const next = this.resolveRedirect(response.location, url);
          // Outra origem (host, porta ou protocolo, inclusive https→http) não recebe os cabeçalhos
          // do cliente (costumam ser chaves de API) nem o corpo, que leva os dados do cliente final.
          if (next.origin !== url.origin) {
            headers = {};
            if (method === 'POST') {
              method = 'GET';
              body = undefined;
            }
          }
          // 301, 302 e 303 refazem como GET sem corpo; 307 e 308 mantêm método e corpo.
          if (response.status !== 307 && response.status !== 308 && method === 'POST') {
            method = 'GET';
            body = undefined;
            headers = withoutBodyHeaders(headers);
          }
          url = next;
          continue;
        }
        if (response.status < 200 || response.status >= 300) {
          throw new ApiCallError('HTTP_ERROR', response.status);
        }
        this.log(method, host, response.status, started);
        return { status: response.status, body: response.body, truncated: response.truncated };
      }
    } catch (error) {
      const failure = error instanceof ApiCallError ? error : this.classify(error, signal);
      this.log(method, host, failure.status ?? null, started, failure.kind);
      throw failure;
    }
  }

  private log(
    method: string,
    host: string,
    status: number | null,
    started: number,
    failure?: ApiCallErrorKind,
  ) {
    // Só método, destino, status e duração: nunca cabeçalho, parâmetro, corpo nem caminho.
    this.logger.log(
      { method, host, status, durationMs: Date.now() - started, ...(failure && { failure }) },
      'chamada de API da intenção',
    );
  }

  private build(intention: IntentionRow, fields: Record<string, string>) {
    const types = new Map(intention.fields.map((field) => [field.jsonName, field.type]));
    const fill = (text: string, encode: (value: string) => string) =>
      text.replace(INTENTION_PLACEHOLDER, (_, name: string) => encode(fields[name] ?? ''));

    let url: URL;
    try {
      url = new URL(fill(intention.url, encodeURIComponent));
    } catch {
      throw new ApiCallError('INVALID_URL');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new ApiCallError('INVALID_URL');

    for (const param of intention.params) {
      url.searchParams.append(
        param.name,
        fill(param.value, (value) => value),
      );
    }
    if (intention.autoGenerateParams) {
      for (const [name, value] of Object.entries(fields)) {
        if (value !== '') url.searchParams.append(name, value);
      }
    }

    const headers: Record<string, string> = { accept: 'application/json, text/plain, */*' };
    for (const header of intention.headers) {
      if (!header.valueEncrypted) continue;
      // Quebra de linha no valor abriria a porta para injetar outro cabeçalho.
      headers[header.name.toLowerCase()] = fill(
        fieldCipher().decrypt(header.valueEncrypted),
        (value) => value,
      ).replace(/[\r\n]+/g, ' ');
    }

    let body: string | undefined;
    if (intention.httpMethod === 'POST') {
      if (intention.autoGenerateBody) {
        body = JSON.stringify(typedFields(fields, types));
      } else if (intention.body) {
        body = fillJsonTemplate(intention.body, fields, types);
      }
      if (body !== undefined && !('content-type' in headers)) {
        headers['content-type'] = 'application/json';
      }
    }
    return { url, headers, body };
  }

  private assertAllowedUrl(url: URL) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new ApiCallError('INVALID_URL');
    // Endereço literal não passa pelo `lookup`, então é conferido aqui.
    const literal = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(literal) && this.options.isBlocked(literal)) throw new ApiCallError('BLOCKED');
  }

  private resolveRedirect(location: string, from: URL): URL {
    try {
      return new URL(location, from);
    } catch {
      throw new ApiCallError('INVALID_URL');
    }
  }

  /** `lookup` que valida cada endereço resolvido e conecta no mesmo endereço validado. */
  private readonly guardedLookup: LookupFunction = (hostname, lookupOptions, callback) => {
    dnsLookup(hostname, { all: true, verbatim: true }).then(
      (addresses) => {
        if (!addresses.length || addresses.some(({ address }) => this.options.isBlocked(address))) {
          const blocked = Object.assign(new Error('destino não permitido'), {
            code: 'BLOCKED_ADDRESS',
          });
          callback(blocked, '', 0);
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

  private send(
    url: URL,
    method: 'GET' | 'POST',
    headers: Record<string, string>,
    body: string | undefined,
    signal: AbortSignal,
  ): Promise<RawResponse> {
    const transport = url.protocol === 'https:' ? https : http;
    const { maxBytes } = this.options;
    return new Promise<RawResponse>((resolve, reject) => {
      const req = transport.request(
        url,
        {
          method,
          headers: {
            ...headers,
            'user-agent': 'GPTThink-Intention/1.0',
            ...(body !== undefined && { 'content-length': String(Buffer.byteLength(body)) }),
          },
          lookup: this.guardedLookup,
          agent: false,
          signal,
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          let done = false;
          const finish = (truncated: boolean) => {
            if (done) return;
            done = true;
            resolve({
              status: res.statusCode ?? 0,
              location: typeof res.headers.location === 'string' ? res.headers.location : null,
              body: Buffer.concat(chunks).toString('utf8'),
              truncated,
            });
          };
          res.on('data', (chunk: Buffer) => {
            if (done) return;
            const room = maxBytes - size;
            if (chunk.length > room) {
              chunks.push(chunk.subarray(0, room));
              size = maxBytes;
              finish(true);
              res.destroy();
              return;
            }
            chunks.push(chunk);
            size += chunk.length;
          });
          res.on('end', () => finish(false));
          res.on('error', (error) => {
            if (!done) reject(error);
          });
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  }

  private classify(error: unknown, signal: AbortSignal): ApiCallError {
    if (signal.aborted) return new ApiCallError('TIMEOUT');
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'BLOCKED_ADDRESS') return new ApiCallError('BLOCKED');
    return new ApiCallError('NETWORK');
  }
}

function withoutBodyHeaders(headers: Record<string, string>): Record<string, string> {
  const { 'content-type': _type, 'content-length': _length, ...rest } = headers;
  return rest;
}

/** Campos coletados com o tipo do campo (número e booleano deixam de ser texto no JSON). */
function typedFields(
  fields: Record<string, string>,
  types: Map<string, IntentionFieldType>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([, value]) => value !== '')
      .map(([name, value]) => [name, typedValue(value, types.get(name))]),
  );
}

function typedValue(value: string, type: IntentionFieldType | undefined): unknown {
  if (type === 'NUMBER') return Number(value);
  if (type === 'BOOLEAN') return value === 'true';
  return value;
}

/**
 * Preenche o corpo JSON do cliente: dentro de aspas entra o texto escapado; fora delas entra o valor
 * em JSON (texto vira string, número e booleano ficam crus, campo vazio vira `null`). Assim tanto
 * `"{{nome}}"` quanto `{{quantidade}}` produzem JSON válido, e nada do que o cliente final disse
 * consegue quebrar a estrutura do corpo.
 */
export function fillJsonTemplate(
  template: string,
  fields: Record<string, string>,
  types: Map<string, IntentionFieldType>,
): string {
  let out = '';
  let inString = false;
  let index = 0;
  while (index < template.length) {
    const char = template[index]!;
    if (!inString && template.startsWith('{{', index)) {
      const match = /^\{\{\s*([^{}\s]+)\s*\}\}/.exec(template.slice(index));
      if (match) {
        const value = fields[match[1]!] ?? '';
        out += value === '' ? 'null' : JSON.stringify(typedValue(value, types.get(match[1]!)));
        index += match[0].length;
        continue;
      }
    }
    if (inString && template.startsWith('{{', index)) {
      const match = /^\{\{\s*([^{}\s]+)\s*\}\}/.exec(template.slice(index));
      if (match) {
        out += JSON.stringify(fields[match[1]!] ?? '').slice(1, -1);
        index += match[0].length;
        continue;
      }
    }
    if (char === '\\' && inString) {
      out += char + (template[index + 1] ?? '');
      index += 2;
      continue;
    }
    if (char === '"') inString = !inString;
    out += char;
    index++;
  }
  return out;
}
