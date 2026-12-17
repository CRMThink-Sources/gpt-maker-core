import { Nack } from '@golevelup/nestjs-rabbitmq';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import { CHANNEL_HEADERS } from '../../shared/messaging/topology';
import { serializeNotice } from './inbound-batch';
import type { InboundBatcher } from './inbound-batcher';
import { InboundConsumer } from './inbound.consumer';
import type { InboundMessage } from './inbound-message';

const message: InboundMessage = {
  tenantId: 't1',
  agentId: 'a1',
  botId: 7,
  dialogId: 'chat1',
  chatId: 1,
  messageId: 2,
  text: '1234',
  params: null,
  user: { id: 5, name: 'Joao', connector: true },
  chat: {
    type: 'L',
    entityType: 'LINES',
    entityId: '',
    entityData1: '',
    entityData2: '',
    entityData3: '',
  },
  language: 'pt',
  receivedAt: new Date().toISOString(),
};

function setup(flush: () => Promise<void> = async () => undefined) {
  const batcher = { flush: vi.fn(flush) } as unknown as InboundBatcher;
  const gate = { check: vi.fn(async () => ({ kind: 'skip-inactive' as const })) };
  const db = { insert: () => ({ values: () => ({ onConflictDoNothing: async () => undefined }) }) };
  const consumer = new InboundConsumer(
    {} as never,
    gate as never,
    batcher,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    db as never,
    { APP_ROLE: 'worker' } as Env,
  );
  return { consumer, batcher, gate };
}

const noticeHeader = { [CHANNEL_HEADERS.batch]: serializeNotice({ seq: 2, attempt: 0 }) };

describe('InboundConsumer: aviso de fechamento do lote', () => {
  it('fecha o lote e não passa pelo gate', async () => {
    const { consumer, batcher, gate } = setup();
    await expect(consumer.onMessage(message, noticeHeader)).resolves.toBeUndefined();
    expect(batcher.flush).toHaveBeenCalledWith(message, { seq: 2, attempt: 0 });
    expect(gate.check).not.toHaveBeenCalled();
  });

  it('falha ao fechar: devolve à fila para tentar de novo', async () => {
    const { consumer } = setup(async () => {
      throw new Error('redis fora do ar');
    });
    const result = await consumer.onMessage(message, noticeHeader);
    expect(result).toBeInstanceOf(Nack);
    expect((result as Nack).requeue).toBe(true);
  });

  it('mensagem sem o cabeçalho segue o caminho normal (gate), sem tocar no lote', async () => {
    const { consumer, batcher, gate } = setup();
    await consumer.onMessage(message, {});
    expect(gate.check).toHaveBeenCalledOnce();
    expect(batcher.flush).not.toHaveBeenCalled();
  });
});

describe('InboundConsumer: mensagem enviada pelo CRM', () => {
  function build(start: () => Promise<string>) {
    const handoff = { start: vi.fn(start), stop: vi.fn(async () => 'stopped') };
    const retry = {
      retryOrDeadLetter: vi.fn(async () => ({ kind: 'retry', attempts: 1 })),
      deadLetter: vi.fn(),
    };
    const db = { insert: () => ({ values: () => ({ onConflictDoNothing: async () => {} }) }) };
    const consumer = new InboundConsumer(
      {} as never,
      { check: async () => ({ kind: 'crm-outbound' }) } as never,
      {} as never,
      retry as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      handoff as never,
      db as never,
      { APP_ROLE: 'worker' } as Env,
    );
    const message = { tenantId: 't1', agentId: 'a1', dialogId: 'chat1', messageId: 1 } as never;
    return { consumer, handoff, retry, message };
  }

  it('transfere ao atendente sem perguntar ao agente', async () => {
    const { consumer, handoff, message } = build(async () => 'started');
    await consumer.process(message, 0);
    expect(handoff.start).toHaveBeenCalledWith({
      tenantId: 't1',
      agentId: 'a1',
      dialogId: 'chat1',
      note: { reason: 'CRM_OUTBOUND', id: expect.stringMatching(/^msg:/) },
    });
  });

  it('falha na transferência: desfaz a marca e retenta', async () => {
    const { consumer, handoff, retry, message } = build(async () => {
      throw new Error('Bitrix fora');
    });
    await consumer.process(message, 0);
    expect(handoff.stop).toHaveBeenCalledWith({ tenantId: 't1', dialogId: 'chat1' });
    expect(retry.retryOrDeadLetter).toHaveBeenCalled();
  });
});
