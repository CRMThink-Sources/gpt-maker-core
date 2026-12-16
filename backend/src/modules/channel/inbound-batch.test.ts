import { describe, expect, it } from 'vitest';
import {
  type BatchItem,
  decideFlush,
  mergeInboundMessages,
  parseNotice,
  serializeNotice,
} from './inbound-batch';
import type { InboundMessage } from './inbound-message';

function message(id: number, text: string, extra: Partial<InboundMessage> = {}): InboundMessage {
  return {
    tenantId: 't1',
    agentId: 'a1',
    botId: 7,
    dialogId: 'chat1',
    chatId: 1,
    messageId: id,
    text,
    params: null,
    user: { id: 5, name: 'Joao', connector: true },
    chat: {
      type: 'L',
      entityType: 'LINES',
      entityId: 'x',
      entityData1: '',
      entityData2: '',
      entityData3: '',
    },
    language: 'pt',
    receivedAt: new Date(Date.UTC(2026, 11, 9, 14, 2, id)).toISOString(),
    ...extra,
  };
}

const item = (seq: number, text = `m${seq}`): BatchItem => ({ seq, message: message(seq, text) });

describe('mergeInboundMessages', () => {
  it('junta os textos na ordem, um por linha, com o id da última', () => {
    const merged = mergeInboundMessages([
      message(1, 'joaovitor@crmthink.com.br'),
      message(2, '1234'),
    ]);
    expect(merged.text).toBe('joaovitor@crmthink.com.br\n1234');
    expect(merged.messageId).toBe(2);
    expect(merged.receivedAt).toBe(message(1, '').receivedAt);
  });

  it('mensagem isolada segue sem alteração', () => {
    const only = message(1, '  oi  ');
    expect(mergeInboundMessages([only])).toBe(only);
  });

  it('ignora textos vazios (mensagem só de anexo)', () => {
    expect(mergeInboundMessages([message(1, ''), message(2, 'a tela do erro')]).text).toBe(
      'a tela do erro',
    );
  });

  it('leva os anexos de todas as mensagens, na ordem, e o texto de todas', () => {
    const photo = message(1, '', { params: { FILE_ID: [10] } });
    const second = message(2, 'essa é a tela do erro', { params: { FILE_ID: [11] } });
    const merged = mergeInboundMessages([photo, second]);
    expect(merged.params).toEqual({ FILE_ID: [10, 11] });
    expect(merged.text).toBe('essa é a tela do erro');
  });

  it('sem anexo em nenhuma, usa os params da última', () => {
    const merged = mergeInboundMessages([
      message(1, 'a', { params: { x: 1 } }),
      message(2, 'b', { params: { y: 2 } }),
    ]);
    expect(merged.params).toEqual({ y: 2 });
  });

  it('lote vazio é erro de programação', () => {
    expect(() => mergeInboundMessages([])).toThrow();
  });
});

describe('decideFlush', () => {
  const at = (seconds: number) => Date.UTC(2026, 11, 9, 14, 2, seconds);
  const maxMs = 10_000;

  it('fecha quando o aviso é o da última mensagem', () => {
    const items = [item(1), item(2)];
    expect(decideFlush({ notice: { seq: 2, attempt: 0 }, items, now: at(5), maxMs })).toBe('flush');
  });

  it('ignora o aviso de uma mensagem que já não é a última', () => {
    const items = [item(1), item(2)];
    expect(decideFlush({ notice: { seq: 1, attempt: 0 }, items, now: at(4), maxMs })).toBe(
      'ignore',
    );
  });

  it('ignora quando não há nada na lista (aviso velho)', () => {
    expect(decideFlush({ notice: { seq: 1, attempt: 0 }, items: [], now: at(5), maxMs })).toBe(
      'ignore',
    );
  });

  it('fecha pelo teto mesmo com mensagem mais nova na lista', () => {
    // Primeira mensagem às 14:02:01; o aviso da 3ª chega às :12 (11 s depois), a 4ª já entrou.
    const items = [item(1), item(2), item(3), item(4)];
    expect(decideFlush({ notice: { seq: 3, attempt: 0 }, items, now: at(12), maxMs })).toBe(
      'flush',
    );
  });

  it('antes do teto continua esperando a última', () => {
    const items = [item(1), item(2), item(3)];
    expect(decideFlush({ notice: { seq: 2, attempt: 0 }, items, now: at(8), maxMs })).toBe(
      'ignore',
    );
  });
});

describe('aviso do lote no cabeçalho', () => {
  it('ida e volta', () => {
    expect(parseNotice(serializeNotice({ seq: 4, attempt: 1 }))).toEqual({ seq: 4, attempt: 1 });
  });

  it('aceita o cabeçalho como buffer', () => {
    expect(parseNotice(Buffer.from(serializeNotice({ seq: 2, attempt: 0 })))).toEqual({
      seq: 2,
      attempt: 0,
    });
  });

  it.each([undefined, null, 'x', '{"seq":"a"}', 3])(
    'cabeçalho inválido (%s) vira null',
    (value) => {
      expect(parseNotice(value)).toBeNull();
    },
  );
});
