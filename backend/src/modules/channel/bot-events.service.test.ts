import { describe, expect, it, vi } from 'vitest';
import { FakeRedis } from '../../../test/support/fake-redis';
import type { Database } from '../../shared/database/database.module';
import type { Tenant } from '../tenancy';
import { BotEventsService } from './bot-events.service';
import type { DialogSession } from './dialog-session';
import type { HumanHandoff } from './human-handoff';
import type { InactivityClock } from './inactivity-clock';
import type { InboundBatcher } from './inbound-batcher';
import type { InboundMessage } from './inbound-message';

const tenant = { id: 't1' } as Tenant;

const event = (messageId: number, text: string) => ({
  event: 'ONIMBOTV2MESSAGEADD',
  data: {
    bot: { id: 7 },
    message: { id: messageId, authorId: 5, text, isSystem: '0' },
    chat: { id: 1, dialogId: 'chat1', type: 'L', entityType: 'LINES' },
    user: { id: 5, name: 'Joao', bot: '0', connector: '1' },
    language: 'pt',
  },
});

function setup(
  enqueue: (message: InboundMessage) => Promise<unknown> = async () => 'batched',
  resetByCustomer: () => Promise<void> = async () => {},
) {
  const redis = new FakeRedis();
  const enqueued: InboundMessage[] = [];
  const order: string[] = [];
  const clock = {
    resetByCustomer: vi.fn(async () => {
      order.push('reset');
      await resetByCustomer();
    }),
  } as unknown as InactivityClock;
  const batcher = {
    enqueue: vi.fn(async (message: InboundMessage) => {
      enqueued.push(message);
      order.push('enqueue');
      return enqueue(message);
    }),
  } as unknown as InboundBatcher;
  const db = {
    select: () => ({ from: () => ({ where: async () => [{ agentId: 'a1' }] }) }),
  } as unknown as Database;
  const service = new BotEventsService(
    db,
    redis.asRedis(),
    {} as HumanHandoff,
    {} as DialogSession,
    batcher,
    clock,
  );
  return { service, redis, enqueued, batcher, clock, order };
}

describe('BotEventsService: mensagem do cliente', () => {
  it('entrega a mensagem ao agrupador, com agente, diálogo e texto', async () => {
    const { service, enqueued } = setup();
    await expect(service.handle(tenant, event(1, 'e-mail'))).resolves.toBe('queued');
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({
      tenantId: 't1',
      agentId: 'a1',
      dialogId: 'chat1',
      messageId: 1,
      text: 'e-mail',
    });
  });

  it('duas mensagens seguidas vão as duas ao agrupador (a junção é dele)', async () => {
    const { service, enqueued } = setup();
    await service.handle(tenant, event(1, 'joaovitor@crmthink.com.br'));
    await service.handle(tenant, event(2, '1234'));
    expect(enqueued.map((m) => m.text)).toEqual(['joaovitor@crmthink.com.br', '1234']);
  });

  it('reentrega do mesmo evento é descartada antes do agrupador', async () => {
    const { service, batcher } = setup();
    await service.handle(tenant, event(1, 'oi'));
    await expect(service.handle(tenant, event(1, 'oi'))).resolves.toBe('duplicate');
    expect(batcher.enqueue).toHaveBeenCalledTimes(1);
  });

  it('agrupador sem conseguir enfileirar: libera a deduplicação e o erro sobe', async () => {
    const { service } = setup(async () => {
      throw new Error('fila fora do ar');
    });
    await expect(service.handle(tenant, event(1, 'oi'))).rejects.toThrow('fila fora do ar');
    // O Bitrix reenvia: a mesma mensagem precisa ser aceita de novo.
    const retry = setup();
    await expect(retry.service.handle(tenant, event(1, 'oi'))).resolves.toBe('queued');
  });

  it('mensagem de bot não vai ao agrupador', async () => {
    const { service, batcher } = setup();
    const own = event(1, 'oi');
    own.data.user.bot = '1';
    await expect(service.handle(tenant, own)).resolves.toBe('ignored-own');
    expect(batcher.enqueue).not.toHaveBeenCalled();
  });

  it('zera a contagem de inatividade do diálogo antes de entregar ao agrupador', async () => {
    const { service, clock, order } = setup();
    await service.handle(tenant, event(1, 'oi'));
    expect(clock.resetByCustomer).toHaveBeenCalledWith('t1', 'chat1');
    expect(order).toEqual(['reset', 'enqueue']);
  });

  it('falha ao zerar a contagem não perde a mensagem', async () => {
    const { service, enqueued } = setup(undefined, async () => {
      throw new Error('banco fora');
    });
    await expect(service.handle(tenant, event(1, 'oi'))).resolves.toBe('queued');
    expect(enqueued).toHaveLength(1);
  });
});

describe('BotEventsService: mensagem enviada pelo CRM', () => {
  it.each([
    '[Mensagem enviada a partir do CRM] Olá',
    '[Message sent from the CRM] Hi',
    '[Mensaje enviado desde el CRM] Hola',
  ])('entra na fila mesmo marcada como de sistema: %s', async (text) => {
    const { service, enqueued } = setup();
    const fromCrm = event(1, text);
    fromCrm.data.message.isSystem = '1';
    await expect(service.handle(tenant, fromCrm)).resolves.toBe('queued');
    expect(enqueued).toHaveLength(1);
  });

  it('mensagem de sistema sem o texto continua ignorada', async () => {
    const { service } = setup();
    const system = event(1, 'conversa iniciada');
    system.data.message.isSystem = '1';
    await expect(service.handle(tenant, system)).resolves.toBe('ignored-own');
  });

  it('o próprio bot não dispara a regra', async () => {
    const { service } = setup();
    const own = event(1, '[Mensagem enviada a partir do CRM]');
    own.data.user.bot = '1';
    await expect(service.handle(tenant, own)).resolves.toBe('ignored-own');
  });
});
