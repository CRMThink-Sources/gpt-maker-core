import { createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isBlockedAddress } from '../../../shared/http/blocked-address';
import { ActionError } from './action-error';

const TIMEOUT_MS = 10_000;

/** Cabeçalho da assinatura: `t=<unix>,v1=<hex HMAC-SHA256 de "<t>.<corpo>">`. */
export const SIGNATURE_HEADER = 'X-GPTMaker-Signature';
export const EVENT_HEADER = 'X-GPTMaker-Event';

/** Assinatura no estilo do Stripe: o timestamp entra no HMAC, e o receptor recusa os antigos. */
export function signPayload(secret: string, body: string, timestamp: number): string {
  const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

// A regra mora em `shared/http`; o re-export mantém o ponto de importação dos testes dos gatilhos.
export { isBlockedAddress };

export interface OutboundWebhookInput {
  url: string;
  secret: string;
  event: string;
  body: Record<string, unknown>;
}

/**
 * Webhook de saída do gatilho (spec agent-triggers): POST JSON com o evento, assinado com o
 * segredo da ação. Destino em rede privada é recusado (o servidor não pode virar ponte para a
 * rede interna) e redirecionamentos não são seguidos. 2xx ⇒ sucesso; 5xx, 429, rede e tempo
 * esgotado ⇒ falha transitória (retentada na 10.7); demais 4xx ⇒ definitiva.
 */
export async function sendOutboundWebhook(
  input: OutboundWebhookInput,
  deps: {
    fetchFn?: typeof fetch;
    resolve?: (host: string) => Promise<string[]>;
    now?: () => number;
  } = {},
): Promise<{ status: number }> {
  const fetchFn = deps.fetchFn ?? ((url, init) => fetch(url, init));
  const resolve =
    deps.resolve ??
    (async (host: string) => (await lookup(host, { all: true })).map((entry) => entry.address));

  const url = new URL(input.url);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new ActionError('URL do webhook precisa ser http ou https', { transient: false });
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await resolve(host);
  } catch (error) {
    throw new ActionError(`endereço do webhook não encontrado: ${host}`, {
      transient: true,
      cause: error,
    });
  }
  if (!addresses.length || addresses.some(isBlockedAddress)) {
    throw new ActionError('URL do webhook aponta para rede privada', { transient: false });
  }

  const body = JSON.stringify(input.body);
  const timestamp = Math.floor((deps.now?.() ?? Date.now()) / 1000);
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'GPTMaker-Conector-Webhook/1',
        [EVENT_HEADER]: input.event,
        [SIGNATURE_HEADER]: signPayload(input.secret, body, timestamp),
      },
      body,
    });
  } catch (error) {
    throw new ActionError('webhook de saída sem resposta', { transient: true, cause: error });
  }
  await response.body?.cancel().catch(() => undefined);
  if (response.ok) return { status: response.status };
  throw new ActionError(`webhook de saída respondeu HTTP ${response.status}`, {
    transient: response.status >= 500 || response.status === 429,
  });
}
