import type Redis from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../../shared/database/database.module';
import type { BitrixClient } from '../bitrix';
import { DeliveryFailureHandler } from './delivery-failure.handler';
import type { HandoffEvents } from './handoff-events';
import type { HumanAttendance } from './human-attendance';
import type { InboundMessage } from './inbound-message';

const message = {
  tenantId: 't',
  agentId: 'a',
  dialogId: 'chat5',
  chatId: 5,
  messageId: 42,
  text: 'oi',
} as unknown as InboundMessage;

function setup(opts: { sent?: boolean; transferFails?: boolean } = {}) {
  const query: Record<string, unknown> = {};
  query.from = () => query;
  query.where = () => Promise.resolve([{ installationId: '1' }]);
  const db = {
    insert: () => ({ values: () => ({ onConflictDoNothing: async () => undefined }) }),
    select: () => query,
  } as unknown as Database;
  const redis = { get: vi.fn(async () => (opts.sent ? '1' : null)) } as unknown as Redis;
  const bitrix = {
    call: vi.fn(async () => {
      if (opts.transferFails) throw new Error('bitrix fora');
    }),
  } as unknown as BitrixClient;
  const record = vi.fn(async () => undefined);
  const handler = new DeliveryFailureHandler(
    bitrix,
    db,
    redis,
    { set: vi.fn(async () => undefined) } as unknown as HumanAttendance,
    undefined,
    undefined,
    { record } as unknown as HandoffEvents,
  );
  return { handler, record };
}

describe('DeliveryFailureHandler registra a transferência', () => {
  it('transferência concluída registra FAILURE com ref msg:<id>', async () => {
    const { handler, record } = setup();
    expect(await handler.handle(message, 3, new Error('x'))).toBe('transferred');
    expect(record).toHaveBeenCalledWith({
      tenantId: 't',
      agentId: 'a',
      dialogId: 'chat5',
      reason: 'FAILURE',
      ref: 'msg:42',
    });
  });

  it('transfer-failed não registra', async () => {
    const { handler, record } = setup({ transferFails: true });
    expect(await handler.handle(message, 3, new Error('x'))).toBe('transfer-failed');
    expect(record).not.toHaveBeenCalled();
  });

  it('already-answered não registra', async () => {
    const { handler, record } = setup({ sent: true });
    expect(await handler.handle(message, 3, new Error('x'))).toBe('already-answered');
    expect(record).not.toHaveBeenCalled();
  });
});
