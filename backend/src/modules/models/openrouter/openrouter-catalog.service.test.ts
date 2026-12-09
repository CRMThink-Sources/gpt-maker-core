import { HttpStatus } from '@nestjs/common';
import type Redis from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import { DomainError } from '../../../shared/http/api-exception.filter';
import type { OpenRouterClient } from './openrouter.client';
import { OpenRouterError } from './openrouter.errors';
import type { NormalizedOpenRouterModel } from './openrouter.normalize';
import {
  CATALOG_FRESH_KEY,
  CATALOG_FRESH_TTL_SECONDS,
  CATALOG_STALE_KEY,
  CATALOG_STALE_TTL_SECONDS,
  OpenRouterCatalogService,
} from './openrouter-catalog.service';

const model = (id: string): NormalizedOpenRouterModel => ({
  id,
  name: id,
  contextLength: 1000,
  pricePromptUsd: 0.000001,
  priceCompletionUsd: 0.000002,
  available: true,
  capabilities: null,
});

/** Redis em memória: só `get` e `set ... EX`. */
function fakeRedis(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  const redis = {
    store,
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string, ..._rest: unknown[]) => {
      store.set(key, value);
      return 'OK';
    }),
  };
  return redis;
}

function setup(listModels: () => Promise<NormalizedOpenRouterModel[]>, redis = fakeRedis()) {
  const client = { listModels: vi.fn(listModels) };
  const service = new OpenRouterCatalogService(
    client as unknown as OpenRouterClient,
    redis as unknown as Redis,
  );
  return { service, client, redis };
}

const stored = (id: string, fetchedAt = '2026-12-04T10:00:00.000Z') =>
  JSON.stringify({ fetchedAt, models: [model(id)] });

describe('OpenRouterCatalogService', () => {
  it('busca no OpenRouter, grava as duas cópias com os TTLs e devolve a lista viva', async () => {
    const { service, client, redis } = setup(async () => [model('a/um')]);

    const result = await service.get();

    expect(result.stale).toBe(false);
    expect(result.models.map((m) => m.id)).toEqual(['a/um']);
    expect(client.listModels).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalledWith(
      CATALOG_FRESH_KEY,
      expect.any(String),
      'EX',
      CATALOG_FRESH_TTL_SECONDS,
    );
    expect(redis.set).toHaveBeenCalledWith(
      CATALOG_STALE_KEY,
      expect.any(String),
      'EX',
      CATALOG_STALE_TTL_SECONDS,
    );
  });

  it('serve o cache vivo sem chamar o OpenRouter', async () => {
    const redis = fakeRedis({ [CATALOG_FRESH_KEY]: stored('b/cache') });
    const { service, client } = setup(async () => [model('x/novo')], redis);

    const result = await service.get();

    expect(result.stale).toBe(false);
    expect(result.models.map((m) => m.id)).toEqual(['b/cache']);
    expect(result.fetchedAt.toISOString()).toBe('2026-12-04T10:00:00.000Z');
    expect(client.listModels).not.toHaveBeenCalled();
  });

  it('com o OpenRouter fora do ar, serve a cópia de reserva marcada como desatualizada', async () => {
    const redis = fakeRedis({ [CATALOG_STALE_KEY]: stored('c/reserva') });
    const { service } = setup(async () => {
      throw new OpenRouterError('UNAVAILABLE', 'fora do ar');
    }, redis);

    const result = await service.get();

    expect(result.stale).toBe(true);
    expect(result.models.map((m) => m.id)).toEqual(['c/reserva']);
  });

  it('sem nenhuma cópia, devolve erro de domínio 503 claro', async () => {
    const { service } = setup(async () => {
      throw new OpenRouterError('UNAVAILABLE', 'fora do ar');
    });

    const error = await service.get().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DomainError);
    expect(error).toMatchObject({
      code: 'OPENROUTER_CATALOG_UNAVAILABLE',
      status: HttpStatus.SERVICE_UNAVAILABLE,
    });
  });

  it('getOrNull devolve null sem nenhuma lista e não esconde outros erros', async () => {
    const down = setup(async () => {
      throw new OpenRouterError('INVALID_RESPONSE', 'lixo');
    });
    await expect(down.service.getOrNull()).resolves.toBeNull();

    const broken = setup(async () => {
      throw new Error('bug');
    });
    await expect(broken.service.getOrNull()).rejects.toThrow('bug');
  });

  it('trata Redis fora do ar ou cache corrompido como cache vazio', async () => {
    const redis = fakeRedis({ [CATALOG_FRESH_KEY]: '{não é json' });
    redis.set.mockRejectedValue(new Error('redis caiu'));
    const { service, client } = setup(async () => [model('d/direto')], redis);

    const result = await service.get();

    expect(result.models.map((m) => m.id)).toEqual(['d/direto']);
    expect(client.listModels).toHaveBeenCalledTimes(1);
  });
});
