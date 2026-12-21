import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import { GAP_BATCH_SIZE, KnowledgeGapsRetentionJob } from './knowledge-gaps-retention.job';
import type { KnowledgeGapsRepository } from './knowledge-gaps.repository';

const NOW = new Date('2026-12-21T12:00:00Z');

function job(deleted: number[]) {
  const purgeOlderThan = vi.fn(async (_cutoff: Date, _batch: number) => deleted.shift() ?? 0);
  const instance = new KnowledgeGapsRetentionJob(
    { purgeOlderThan } as unknown as KnowledgeGapsRepository,
    { ENGINE_HISTORY_RETENTION_DAYS: 90 } as Env,
    {} as never,
  );
  return { instance, purgeOlderThan };
}

describe('KnowledgeGapsRetentionJob.purge', () => {
  it('usa o mesmo prazo do histórico como corte', async () => {
    const { instance, purgeOlderThan } = job([0]);

    await instance.purge(NOW);

    const cutoff = purgeOlderThan.mock.calls[0]![0] as Date;
    expect(cutoff.toISOString()).toBe('2026-09-22T12:00:00.000Z');
  });

  it('apaga em lotes até esvaziar e soma o total', async () => {
    const { instance, purgeOlderThan } = job([GAP_BATCH_SIZE, GAP_BATCH_SIZE, 12]);

    expect(await instance.purge(NOW)).toBe(GAP_BATCH_SIZE * 2 + 12);
    expect(purgeOlderThan).toHaveBeenCalledTimes(3);
  });

  it('para no teto de lotes por rodada', async () => {
    const { instance, purgeOlderThan } = job(Array(200).fill(GAP_BATCH_SIZE));

    await instance.purge(NOW);

    expect(purgeOlderThan).toHaveBeenCalledTimes(50);
  });
});
