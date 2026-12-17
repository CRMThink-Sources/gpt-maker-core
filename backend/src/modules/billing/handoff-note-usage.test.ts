import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../../shared/database/database.module';
import { HandoffNoteUsage } from './handoff-note-usage';

describe('custo do resumo de transferência', () => {
  it('modelo fora do catálogo não falha nem grava', async () => {
    const query = {
      from: () => query,
      where: () => query,
      orderBy: () => query,
      limit: async () => [],
    };
    const insert = vi.fn();
    const usage = new HandoffNoteUsage({ select: () => query, insert } as unknown as Database);
    await expect(
      usage.record({
        tenantId: 't',
        agentId: 'a',
        noteKey: 'k',
        openrouterModelId: 'fora',
        usage: { promptTokens: 1, completionTokens: 1, reportedCostUsd: null },
      }),
    ).resolves.toBeUndefined();
    expect(insert).not.toHaveBeenCalled();
  });
});
