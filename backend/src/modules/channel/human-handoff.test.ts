import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../../shared/database/database.module';
import type { BitrixClient } from '../bitrix';
import type { GptMakerClient } from '../gptmaker';
import type { HandoffEvents } from './handoff-events';
import type { HandoffNotes } from './handoff-notes';
import type { HumanAttendance } from './human-attendance';
import { HumanHandoff } from './human-handoff';

const base = {
  tenantId: 't',
  agentId: 'a',
  dialogId: 'chat7',
  note: { reason: 'INACTIVITY' as const, id: 'msg:9' },
};

function setup(options: { owner?: boolean; recordFails?: boolean } = {}) {
  const row = options.owner === false ? [] : [{ gptmakerAgentId: null, installationId: '1' }];
  const query: Record<string, unknown> = {};
  query.from = () => query;
  query.innerJoin = () => query;
  query.where = () => Promise.resolve(row);
  const db = { select: () => query } as unknown as Database;
  const record = vi.fn(async () => {
    if (options.recordFails) throw new Error('falhou');
  });
  const handoff = new HumanHandoff(
    { set: vi.fn() } as unknown as HumanAttendance,
    { call: vi.fn() } as unknown as BitrixClient,
    { startHuman: vi.fn(), stopHuman: vi.fn() } as unknown as GptMakerClient,
    db,
    { deliver: vi.fn() } as unknown as HandoffNotes,
    { record } as unknown as HandoffEvents,
  );
  return { handoff, record };
}

describe('HumanHandoff.start registra o evento', () => {
  it('uma vez, com o motivo e o ref da nota', async () => {
    const { handoff, record } = setup();
    expect(await handoff.start(base)).toBe('started');
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith({
      tenantId: 't',
      agentId: 'a',
      dialogId: 'chat7',
      reason: 'INACTIVITY',
      ref: 'msg:9',
    });
  });

  it('não registra quando o agente é desconhecido (skipped)', async () => {
    const { handoff, record } = setup({ owner: false });
    expect(await handoff.start(base)).toBe('skipped');
    expect(record).not.toHaveBeenCalled();
  });

  it('falha do registro não muda o retorno', async () => {
    const { handoff } = setup({ recordFails: true });
    await expect(handoff.start(base)).resolves.toBe('started');
  });
});
