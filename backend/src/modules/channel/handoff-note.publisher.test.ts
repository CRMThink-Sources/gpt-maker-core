import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../../shared/database/database.module';
import { type BitrixClient, BitrixError } from '../bitrix';
import { HandoffNotePublisher } from './handoff-note.publisher';
import type { HandoffNoteJob } from './handoff-note.types';

const job: HandoffNoteJob = {
  tenantId: 'tenant-1',
  agentId: 'agent-1',
  dialogId: 'chat7',
  reason: 'INTENTION',
  id: 'msg:1',
};

function publisher(rows: unknown[], call = vi.fn().mockResolvedValue({})) {
  const db = {
    select: () => ({ from: () => ({ innerJoin: () => ({ where: async () => rows }) }) }),
  } as unknown as Database;
  return { call, publisher: new HandoffNotePublisher({ call } as unknown as BitrixClient, db) };
}

const bot = { botId: '42', installationId: '88' };

describe('publicação da nota na conversa', () => {
  it('envia pelo bot do agente como mensagem de sistema, sem BB-code do contato', async () => {
    const { call, publisher: notes } = publisher([bot]);

    expect(await notes.publish(job, 'Quer: falar com [USER=1]Ana[/USER]')).toBe(true);
    expect(call).toHaveBeenCalledWith(88, 'imbot.v2.Chat.Message.send', {
      botId: 42,
      dialogId: 'chat7',
      fields: {
        message: 'Quer: falar com (USER=1)Ana(/USER)',
        system: true,
        urlPreview: false,
      },
    });
  });

  it('agente sem bot não publica', async () => {
    const { call, publisher: notes } = publisher([]);

    expect(await notes.publish(job, 'nota')).toBe(false);
    expect(call).not.toHaveBeenCalled();
  });

  it('recusa do Bitrix24 devolve falso, sem lançar', async () => {
    const refused = vi
      .fn()
      .mockRejectedValue(
        new BitrixError(
          'API_ERROR',
          'imbot.v2.Chat.Message.send',
          'ACCESS_DENIED',
          'Access denied',
        ),
      );

    expect(await publisher([bot], refused).publisher.publish(job, 'nota')).toBe(false);
  });
});
