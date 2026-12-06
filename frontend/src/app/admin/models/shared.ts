import { ApiRequestError } from '@/lib/platform-session';

/** Texto de uma falha da API; falha sem código de domínio (rede, `HTTP_*`) usa o `fallback`. */
export function message(e: unknown, fallback: string): string {
  return e instanceof ApiRequestError && !e.code.startsWith('HTTP_') ? e.message : fallback;
}

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}
