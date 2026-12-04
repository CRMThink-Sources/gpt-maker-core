import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { DomainError } from '../../../shared/http/api-exception.filter';
import { REDIS } from '../../../shared/redis/redis.module';
import { OpenRouterClient } from './openrouter.client';
import { OpenRouterError } from './openrouter.errors';
import type { NormalizedOpenRouterModel } from './openrouter.normalize';

/** Cópia viva: evita bater no OpenRouter a cada abertura da tela (design D4). */
export const CATALOG_FRESH_KEY = 'openrouter:catalog:fresh';
/** Cópia de reserva, servida com aviso quando o OpenRouter não responde. */
export const CATALOG_STALE_KEY = 'openrouter:catalog:stale';
export const CATALOG_FRESH_TTL_SECONDS = 5 * 60;
export const CATALOG_STALE_TTL_SECONDS = 24 * 60 * 60;

export interface OpenRouterCatalogSnapshot {
  models: NormalizedOpenRouterModel[];
  /** Cópia de reserva: o OpenRouter não respondeu e esta é a última lista obtida. */
  stale: boolean;
  fetchedAt: Date;
}

interface StoredCatalog {
  fetchedAt: string;
  models: NormalizedOpenRouterModel[];
}

/**
 * Catálogo do OpenRouter com cache no Redis (spec openrouter-models, design D4): TTL de 5 min;
 * se o OpenRouter falhar, serve a cópia de até 24 h marcada como desatualizada; sem cópia
 * alguma, erro de domínio claro (503) que a tela trata sem derrubar o resto da página.
 * Falha do próprio Redis é tratada como cache vazio: nunca impede a consulta ao OpenRouter.
 */
@Injectable()
export class OpenRouterCatalogService {
  private readonly logger = new Logger(OpenRouterCatalogService.name);

  constructor(
    private readonly client: OpenRouterClient,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async get(): Promise<OpenRouterCatalogSnapshot> {
    const fresh = await this.read(CATALOG_FRESH_KEY);
    if (fresh) return { ...fresh, stale: false };

    try {
      const models = await this.client.listModels();
      const stored: StoredCatalog = { fetchedAt: new Date().toISOString(), models };
      await this.write(stored);
      return { models, stale: false, fetchedAt: new Date(stored.fetchedAt) };
    } catch (error) {
      if (!(error instanceof OpenRouterError)) throw error;
      this.logger.warn(`catálogo indisponível: ${error.message}`);
      const backup = await this.read(CATALOG_STALE_KEY);
      if (backup) return { ...backup, stale: true };
      throw new DomainError(
        'OPENROUTER_CATALOG_UNAVAILABLE',
        'O catálogo do OpenRouter está indisponível no momento. Tente novamente em instantes.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  /**
   * Catálogo para quem não pode falhar por causa dele (aviso de divergência, validação de cadastro
   * que já tem outra fonte): `null` em vez de erro quando não há nenhuma lista.
   */
  async getOrNull(): Promise<OpenRouterCatalogSnapshot | null> {
    try {
      return await this.get();
    } catch (error) {
      if (error instanceof DomainError && error.code === 'OPENROUTER_CATALOG_UNAVAILABLE') {
        return null;
      }
      throw error;
    }
  }

  private async read(key: string): Promise<Omit<OpenRouterCatalogSnapshot, 'stale'> | null> {
    try {
      const raw = await this.redis.get(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as StoredCatalog;
      const fetchedAt = new Date(parsed.fetchedAt);
      if (!Array.isArray(parsed.models) || Number.isNaN(fetchedAt.getTime())) return null;
      return { models: parsed.models, fetchedAt };
    } catch (error) {
      this.logger.warn(`cache do catálogo ilegível (${key}): ${(error as Error).message}`);
      return null;
    }
  }

  private async write(stored: StoredCatalog): Promise<void> {
    const raw = JSON.stringify(stored);
    try {
      await Promise.all([
        this.redis.set(CATALOG_FRESH_KEY, raw, 'EX', CATALOG_FRESH_TTL_SECONDS),
        this.redis.set(CATALOG_STALE_KEY, raw, 'EX', CATALOG_STALE_TTL_SECONDS),
      ]);
    } catch (error) {
      this.logger.warn(`não foi possível gravar o cache do catálogo: ${(error as Error).message}`);
    }
  }
}
