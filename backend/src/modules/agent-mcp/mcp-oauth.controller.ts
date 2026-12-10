import { randomBytes } from 'node:crypto';
import { Controller, Get, Inject, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Redis } from 'ioredis';
import { REDIS } from '../../shared/redis/redis.module';
import { type CallbackReason, McpOAuthService } from './mcp-oauth.service';

/** Retornos por IP por minuto; a página é pública, então tem teto. */
const RATE_LIMIT = 30;

const MESSAGES: Record<CallbackReason, { title: string; text: string }> = {
  connected: {
    title: 'Conexão autorizada',
    text: 'A conexão foi autorizada. Você já pode fechar esta janela e voltar ao portal.',
  },
  denied: {
    title: 'Autorização negada',
    text: 'O acesso não foi autorizado. Feche esta janela e, se quiser, autorize de novo no portal.',
  },
  invalid: {
    title: 'Link inválido ou expirado',
    text: 'Este retorno não é mais válido. Feche esta janela e autorize de novo no portal.',
  },
  failed: {
    title: 'Não foi possível concluir',
    text: 'A autorização não foi concluída. Feche esta janela e tente de novo no portal.',
  },
};

/**
 * Retorno do provedor OAuth das conexões MCP (spec engine-mcp-oauth, design D8). Rota pública, fora
 * do prefixo `/mcp` (que tem CORS aberto): só age pelo `state`, não reflete nada da URL na página,
 * não deixa cache nem envia a URL a terceiros e responde sempre o mesmo corpo por situação.
 */
@Controller('oauth/mcp')
export class McpOAuthController {
  constructor(
    private readonly oauth: McpOAuthService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  @Get('callback')
  async callback(
    @Query('state') state: unknown,
    @Query('code') code: unknown,
    @Query('error') error: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const nonce = randomBytes(16).toString('base64');
    res.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'`,
    });
    if (await this.limited(clientIp(req))) {
      res
        .status(429)
        .type('html')
        .send(page('failed', null, nonce));
      return;
    }
    const result = await this.oauth.handleCallback({
      state: text(state),
      code: text(code),
      error: text(error),
    });
    res
      .status(200)
      .type('html')
      .send(page(result.reason, result.openerOrigin, nonce));
  }

  /** Falha do Redis não derruba o retorno: o `state` de uso único já protege o fluxo. */
  private async limited(ip: string): Promise<boolean> {
    const key = `mcp:oauth:callback:${ip}`;
    try {
      // Cria com validade na mesma operação, para a chave nunca ficar sem TTL.
      await this.redis.set(key, 0, 'EX', 60, 'NX');
      return (await this.redis.incr(key)) > RATE_LIMIT;
    } catch {
      return false;
    }
  }
}

/**
 * IP do cliente atrás do Caddy: o API não confia em `trust proxy`, então `req.ip` seria o do proxy
 * para todos (um só limite global). O último item de `X-Forwarded-For` é o que o Caddy acrescentou.
 */
function clientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const last = (Array.isArray(forwarded) ? forwarded.join(',') : forwarded)
    ?.split(',')
    .pop()
    ?.trim();
  return last || req.ip || 'desconhecido';
}

/** Só texto simples e de tamanho limitado entra no fluxo; o resto é descartado. */
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= 2048 ? value : undefined;
}

const escape = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Página mínima: o texto vem de tabela fixa e a origem de `FRONTEND_ORIGINS` (configuração, nunca da
 * requisição). O `postMessage` só vai à origem do portal que iniciou a autorização e só diz se
 * deu certo, nunca `code` nem token.
 */
function page(reason: CallbackReason, openerOrigin: string | null, nonce: string): string {
  const { title, text: body } = MESSAGES[reason];
  const status = reason === 'connected' ? 'connected' : 'failed';
  const script = openerOrigin
    ? `<script nonce="${nonce}">try{window.opener&&window.opener.postMessage({type:'mcp-oauth',status:${JSON.stringify(status)}},${JSON.stringify(openerOrigin).replace(/</g, '\\u003c')})}catch(e){}</script>`
    : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${escape(title)}</title><style>body{font-family:system-ui,sans-serif;margin:3rem auto;max-width:28rem;padding:0 1rem;color:#18181b}h1{font-size:1.25rem}</style></head><body><h1>${escape(title)}</h1><p>${escape(body)}</p>${script}</body></html>`;
}
