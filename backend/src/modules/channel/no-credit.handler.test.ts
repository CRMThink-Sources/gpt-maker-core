import type Redis from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../../shared/database/database.module';
import type { BitrixClient } from '../bitrix';
import type { HandoffEvents } from './handoff-events';
import type { InboundMessage } from './inbound-message';
import { NoCreditHandler } from './no-credit.handler';

const message = {
  tenantId: 't',
  agentId: 'a',
  dialogId: 'chat5',
  chatId: 5,
  messageId: 42,
  botId: 1,
  text: 'oi',
} as unknown as InboundMessage;

function setup(opts: { transferError?: unknown } = {}) {
  const query: Record<string, unknown> = {};
  query.from = () => query;
  query.where = () => Promise.resolve([{ locale: 'pt-BR' }]);
  const db = {
    insert: () => ({ values: () => ({ onConflictDoNothing: async () => undefined }) }),
    select: () => query,
  } as unknown as Database;
  const redis = { get: vi.fn(async () => null), set: vi.fn() } as unknown as Redis;
  const bitrix = {
    call: vi.fn(async (_i: number, method: string) => {
      if (method === 'imopenlines.bot.session.operator' && opts.transferError) {
        throw opts.transferError;
      }
    }),
  } as unknown as BitrixClient;
  const record = vi.fn(async () => undefined);
  const handler = new NoCreditHandler(bitrix, db, redis, undefined, {
    record,
  } as unknown as HandoffEvents);
  return { handler, record };
}

describe('NoCreditHandler registra a transferência', () => {
  it('transferência concluída registra NO_CREDIT com ref msg:<id>', async () => {
    const { handler, record } = setup();
    await handler.handle(message, 1, 0);
    expect(record).toHaveBeenCalledWith({
      tenantId: 't',
      agentId: 'a',
      dialogId: 'chat5',
      reason: 'NO_CREDIT',
      ref: 'msg:42',
    });
  });

  it('falha transitória na transferência não registra', async () => {
    const { handler, record } = setup({
      transferError: new Error('bitrix fora'),
    });
    await expect(handler.handle(message, 1, 0)).rejects.toBeDefined();
    expect(record).not.toHaveBeenCalled();
  });
});
