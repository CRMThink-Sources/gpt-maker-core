import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { REDIS } from '../../shared/redis/redis.module';

/** Mensagem fixa e neutra do limite diário (spec internal-engine, "Limites de proteção de custo"). */
export const DAILY_LIMIT_NOTICE =
  'No momento não consigo continuar este atendimento automático. Obrigado pela compreensão.';

/** Agente que o limite avalia: só o que importa para a decisão. */
export interface LimitedAgent {
  id: string;
  tenantId: string;
  settings: {
    timezone?: string;
    enabledHumanTransfer?: boolean;
    maxDailyMessages?: number | null;
    maxDailyMessagesLimitAction?: string;
  };
}

export type LimitDecision =
  | { allowed: true }
  | {
      allowed: false;
      /** Aviso a entregar ao cliente; `null` ⇒ silêncio (já avisado neste período ou bloqueio). */
      notice: string | null;
      /** Passar o diálogo a um humano depois do aviso. */
      handoff: boolean;
    };

const TEMP_BLOCK_SECONDS: Record<string, number> = {
  TEMP_BLOCK_30S: 30,
  TEMP_BLOCK_5M: 300,
  TEMP_BLOCK_10M: 600,
  TEMP_BLOCK_30M: 1800,
  TEMP_BLOCK_1H: 3600,
};
const DAY_SECONDS = 86_400;

const SILENT = { allowed: false, notice: null, handoff: false } as const;

/**
 * Limites de custo do motor interno no Redis (design D11): respostas por dia por agente e por
 * tenant (protetivos da CRMThink, por ambiente) e o `maxDailyMessages` do próprio agente com a
 * sua ação. O dia é o do fuso do agente. Estourar um limite nunca lança: a decisão volta ao
 * motor, e as demais conversas, agentes e tenants seguem normalmente.
 */
@Injectable()
export class EngineLimits {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async admit(
    agent: LimitedAgent,
    dialogKey: string,
    messageId: string,
    now = new Date(),
  ): Promise<LimitDecision> {
    const day = dayOf(now, agent.settings.timezone);
    const blockKey = `engine:block:${agent.id}`;
    if (await this.redis.exists(blockKey)) return SILENT;

    const agentKey = `engine:count:agent:${agent.id}:${day}`;
    const tenantKey = `engine:count:tenant:${agent.tenantId}:${day}`;
    // Retentativa da mesma mensagem (falha do modelo, fila) não gasta o limite de novo.
    const firstTime =
      (await this.redis.set(`engine:counted:${messageId}`, '1', 'EX', 2 * DAY_SECONDS, 'NX')) ===
      'OK';
    const [agentCount, tenantCount] = await Promise.all([
      firstTime ? this.bump(agentKey) : this.read(agentKey),
      firstTime ? this.bump(tenantKey) : this.read(tenantKey),
    ]);

    const own = agent.settings.maxDailyMessages;
    if (typeof own === 'number' && agentCount > own) {
      return this.ownLimit(agent, blockKey, `${agent.id}:${dialogKey}:${day}`, messageId);
    }
    if (
      agentCount > this.env.ENGINE_DAILY_LIMIT_PER_AGENT ||
      tenantCount > this.env.ENGINE_DAILY_LIMIT_PER_TENANT
    ) {
      return this.protective(agent, `${agent.id}:${dialogKey}:${day}`, messageId);
    }
    return { allowed: true };
  }

  /** Limite do agente: a ação escolhida pelo cliente (bloqueio por tempo, bloqueio do dia ou transferência). */
  private async ownLimit(
    agent: LimitedAgent,
    blockKey: string,
    noticeId: string,
    messageId: string,
  ): Promise<LimitDecision> {
    const action = agent.settings.maxDailyMessagesLimitAction ?? 'TRANSFER';
    const seconds = TEMP_BLOCK_SECONDS[action];
    if (seconds) {
      await this.redis.set(blockKey, '1', 'EX', seconds);
      return SILENT;
    }
    if (action === 'BLOCK') {
      await this.redis.set(blockKey, '1', 'EX', DAY_SECONDS);
      return SILENT;
    }
    return this.protective(agent, noticeId, messageId, true);
  }

  /** Aviso uma vez por diálogo e período; depois, transferência se habilitada, senão silêncio. */
  private async protective(
    agent: LimitedAgent,
    noticeId: string,
    messageId: string,
    forceTransfer = false,
  ): Promise<LimitDecision> {
    const key = `engine:notice:${noticeId}`;
    const first = await this.redis.set(key, messageId, 'EX', DAY_SECONDS, 'NX');
    // A marca guarda a mensagem que levou o aviso: a retentativa dela refaz o aviso (o envio pode
    // ter falhado), enquanto outra mensagem do mesmo diálogo fica em silêncio.
    if (first !== 'OK' && (await this.redis.get(key)) !== messageId) return SILENT;
    return {
      allowed: false,
      notice: DAILY_LIMIT_NOTICE,
      handoff: forceTransfer || agent.settings.enabledHumanTransfer === true,
    };
  }

  /** Incrementa e garante o TTL na mesma ida ao Redis (sem chave eterna se o processo cair). */
  private async bump(key: string): Promise<number> {
    const results = await this.redis
      .multi()
      .incr(key)
      .expire(key, 2 * DAY_SECONDS, 'NX')
      .exec();
    return Number(results?.[0]?.[1] ?? 0);
  }

  private async read(key: string): Promise<number> {
    return Number((await this.redis.get(key)) ?? 0);
  }
}

/** Data (`AAAA-MM-DD`) no fuso do agente; fuso inválido cai em São Paulo. */
export function dayOf(now: Date, timezone: string | undefined): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  try {
    return format(timezone ?? 'America/Sao_Paulo');
  } catch {
    return format('America/Sao_Paulo');
  }
}
