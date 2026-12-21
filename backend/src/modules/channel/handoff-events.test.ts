import type { HandoffReasonCode } from '@gptmaker/contracts';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { Database } from '../../shared/database/database.module';
import { HandoffEvents } from './handoff-events';
import type { HandoffReason } from './handoff-note.types';

const input = {
  tenantId: 't',
  agentId: 'a',
  dialogId: 'chat1',
  reason: 'INACTIVITY' as const,
  ref: 'msg:1',
};

function setup(fail = false) {
  const onConflictDoNothing = vi.fn(async () => {
    if (fail) throw new Error('texto da conversa');
  });
  const values = vi.fn(() => ({ onConflictDoNothing }));
  const insert = vi.fn(() => ({ values }));
  const events = new HandoffEvents({ insert } as unknown as Database);
  return { events, values, onConflictDoNothing };
}

describe('HandoffEvents', () => {
  it('grava o evento com os campos e ignora conflito do mesmo ref', async () => {
    const { events, values, onConflictDoNothing } = setup();
    await events.record(input);
    expect(values).toHaveBeenCalledWith(input);
    expect(onConflictDoNothing).toHaveBeenCalledTimes(1);
  });

  it('erro do banco não propaga', async () => {
    const { events } = setup(true);
    await expect(events.record(input)).resolves.toBeUndefined();
  });

  it('os motivos do canal e do contrato são os mesmos', () => {
    expectTypeOf<HandoffReason>().toEqualTypeOf<HandoffReasonCode>();
  });
});
