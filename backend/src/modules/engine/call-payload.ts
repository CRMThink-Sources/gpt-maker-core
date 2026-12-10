import { gunzipSync, gzipSync } from 'node:zlib';
import type { ChatCompletion, ChatRequest } from '../models';

/**
 * Conteúdo de cada chamada ao modelo (spec engine-call-payload). Aqui mora só a transformação:
 * captura da request no momento da chamada (a lista de mensagens muda a cada rodada), troca de
 * imagem por marcador, corte de textos enormes e a embalagem (gzip + base64) que a coluna cifra.
 */

/** Maior texto de um campo antes do corte; passa disso, o registro vai marcado como truncado. */
export const MAX_FIELD_CHARS = 64 * 1024;

/** Uma chamada capturada, ainda em memória. `response` nulo = a chamada falhou no provedor. */
export interface CapturedCall {
  index: number;
  request: string;
  response: string | null;
  truncated: boolean;
  errorKind: string | null;
}

/** O que o `converse` acumula e o `reply` grava junto do rastro ou da falha. */
export interface CallRecorder {
  /** Congela a request agora e devolve a captura para fechar com a response ou o erro. */
  open(request: ChatRequest): OpenCall;
  readonly calls: CapturedCall[];
}

export interface OpenCall {
  index: number;
  done(result: ChatCompletion): void;
  failed(errorKind: string): void;
}

/** Imagem vira `{ type: 'image', omitted: true, bytes }`: o base64 nunca é gravado. */
function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (record.type === 'image_url') {
      const url = (record.image_url as { url?: unknown } | undefined)?.url;
      return { type: 'image', omitted: true, bytes: typeof url === 'string' ? url.length : 0 };
    }
    return Object.fromEntries(Object.entries(record).map(([key, v]) => [key, redact(v)]));
  }
  return value;
}

/** JSON com cada texto acima do teto cortado; diz se cortou algo. */
export function serialize(value: unknown): { json: string; truncated: boolean } {
  let truncated = false;
  const json = JSON.stringify(redact(value), (_key, v: unknown) => {
    if (typeof v === 'string' && v.length > MAX_FIELD_CHARS) {
      truncated = true;
      return `${v.slice(0, MAX_FIELD_CHARS)}… [cortado: ${v.length - MAX_FIELD_CHARS} caracteres]`;
    }
    return v;
  });
  return { json, truncated };
}

/** JSON → gzip → base64: o que a coluna cifrada guarda. */
export const pack = (json: string): string =>
  gzipSync(Buffer.from(json, 'utf8')).toString('base64');

/** Inverso de `pack`; conteúdo ilegível vira `null` (a tela trata como indisponível). */
export function unpack(packed: string): unknown {
  try {
    return JSON.parse(gunzipSync(Buffer.from(packed, 'base64')).toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

export function newRecorder(): CallRecorder {
  const calls: CapturedCall[] = [];
  return {
    calls,
    open(request) {
      const index = calls.length;
      const sent = serialize({
        model: request.model,
        messages: request.messages,
        tools: request.tools ?? [],
        maxTokens: request.maxTokens ?? null,
        reasoningEffort: request.reasoningEffort ?? null,
      });
      const call: CapturedCall = {
        index,
        request: sent.json,
        response: null,
        truncated: sent.truncated,
        errorKind: null,
      };
      calls.push(call);
      return {
        index,
        done(result) {
          const got = serialize({
            content: result.content,
            toolCalls: result.toolCalls,
            finishReason: result.finishReason,
            usage: result.usage,
          });
          call.response = got.json;
          call.truncated = call.truncated || got.truncated;
        },
        failed(errorKind) {
          call.errorKind = errorKind;
        },
      };
    },
  };
}
