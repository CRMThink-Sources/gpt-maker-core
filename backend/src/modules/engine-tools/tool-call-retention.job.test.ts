import type Redis from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import { ToolCallRetentionJob, TOOL_CALL_BATCH_SIZE } from './tool-call-retention.job';
import type { ToolCallRepository } from './tool-call.repository';

const DAY = 86_400_000;
const NOW = new Date('2026-12-07T12:00:00Z');

function job(
  purge: (cutoff: Date, batch: number) => Promise<number>,
  lock = 'OK' as string | null,
) {
  const redis = { set: vi.fn(async () => lock), eval: vi.fn(async () => 1) };
  const instance = new ToolCallRetentionJob(
    { purgeOlderThan: vi.fn(purge) } as unknown as ToolCallRepository,
    { ENGINE_TOOL_CALL_RETENTION_DAYS: 30 } as Env,
    redis as unknown as Redis,
  );
  return { instance, redis };
}

describe('ToolCallRetentionJob', () => {
  it('apaga o que passou do prazo, calculado pelos dias configurados', async () => {
    const purge = vi.fn(async () => 7);
    const { instance } = job(purge);
    expect(await instance.purge(NOW)).toBe(7);
    expect(purge).toHaveBeenCalledWith(new Date(NOW.getTime() - 30 * DAY), TOOL_CALL_BATCH_SIZE);
  });

  it('continua em lotes enquanto o lote vier cheio e para no primeiro incompleto', async () => {
    const results = [TOOL_CALL_BATCH_SIZE, TOOL_CALL_BATCH_SIZE, 10];
    const purge = vi.fn(async () => results.shift() ?? 0);
    const { instance } = job(purge);
    expect(await instance.purge(NOW)).toBe(TOOL_CALL_BATCH_SIZE * 2 + 10);
    expect(purge).toHaveBeenCalledTimes(3);
  });

  it('tem teto de lotes por rodada, para não prender o banco', async () => {
    const purge = vi.fn(async () => TOOL_CALL_BATCH_SIZE);
    const { instance } = job(purge);
    await instance.purge(NOW);
    expect(purge).toHaveBeenCalledTimes(50);
  });

  it('com o lock ocupado por outro processo, não apaga nada', async () => {
    const purge = vi.fn(async () => 1);
    const { instance } = job(purge, null);
    await instance.run();
    expect(purge).not.toHaveBeenCalled();
  });

  it('erro ao apagar não derruba o processo e o lock é liberado', async () => {
    const { instance, redis } = job(async () => {
      throw new Error('banco fora');
    });
    await expect(instance.run()).resolves.toBeUndefined();
    expect(redis.eval).toHaveBeenCalled();
  });
});
