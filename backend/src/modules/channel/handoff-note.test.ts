import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import type { Database } from '../../shared/database/database.module';
import type { BalanceReader, HandoffNoteUsage } from '../billing';
import type { HandoffSummarizer } from '../engine';
import { handoffNoteText } from './handoff-note-text';
import type { HandoffNotePublisher } from './handoff-note.publisher';
import { HandoffNoteSender, SUMMARY_TIMEOUT_MS } from './handoff-note.sender';
import { type HandoffNoteJob, HandoffNotes } from './handoff-notes';

const job: HandoffNoteJob = {
  tenantId: 't',
  agentId: 'a',
  dialogId: 'chat1',
  reason: 'INTENTION',
  id: 'msg:1',
};

/** Banco falso: cada `select` devolve a próxima lista. */
function database(...results: unknown[][]): Database {
  const next = () => Promise.resolve(results.shift() ?? []);
  const query: Record<string, unknown> = {};
  query.from = () => query;
  query.innerJoin = () => query;
  query.where = next;
  return { select: () => query } as unknown as Database;
}

describe('pedido da nota', () => {
  function setup(options: { enabled?: boolean; provider?: string; fail?: boolean } = {}) {
    const send = vi.fn(async () => {
      if (options.fail) throw new Error('banco fora');
    });
    const notes = new HandoffNotes(
      { HANDOFF_NOTE_ENABLED: options.enabled ?? true } as Env,
      database([{ provider: options.provider ?? 'openrouter' }]),
      { send } as unknown as HandoffNoteSender,
    );
    return { notes, send };
  }

  it('envia para agente de motor interno', async () => {
    const { notes, send } = setup();
    await notes.deliver(job);
    expect(send).toHaveBeenCalledWith(job);
  });

  it.each([
    ['chave desligada', { enabled: false }, job],
    ['agente do GPTMaker', { provider: 'gptmaker' }, job],
    ['conversa de teste', {}, { ...job, dialogId: 'test-abc' }],
  ])('não envia: %s', async (_name, options, input) => {
    const { notes, send } = setup(options);
    await notes.deliver(input);
    expect(send).not.toHaveBeenCalled();
  });

  it('falha ao enviar não sobe', async () => {
    const { notes } = setup({ fail: true });
    await expect(notes.deliver(job)).resolves.toBeUndefined();
  });
});

describe('envio da nota', () => {
  function setup(options: { claimed?: boolean; balance?: number; fail?: boolean } = {}) {
    const publish = vi.fn().mockResolvedValue(true);
    const summarize = vi.fn(async () => {
      if (options.fail) throw new Error('modelo fora');
      return {
        summary: { wants: 'trocar de plano', done: 'consultou', pending: 'valor' },
        usage: { promptTokens: 1, completionTokens: 1, reportedCostUsd: null },
      };
    });
    const record = vi.fn().mockResolvedValue(undefined);
    const sender = new HandoffNoteSender(
      { HANDOFF_NOTE_MODEL: 'modelo' } as Env,
      database([{ locale: 'pt-BR' }], [{ contactName: 'Maria' }]),
      { set: vi.fn().mockResolvedValue(options.claimed === false ? null : 'OK') } as never,
      {
        collect: vi.fn().mockResolvedValue({
          lines: [{ from: 'contact', text: 'quero trocar de plano' }],
          tools: [],
        }),
        summarize,
      } as unknown as HandoffSummarizer,
      { total: vi.fn().mockResolvedValue(options.balance ?? 10) } as unknown as BalanceReader,
      { record } as unknown as HandoffNoteUsage,
      { publish } as unknown as HandoffNotePublisher,
    );
    return { sender, publish, summarize, record };
  }

  it('publica o resumo e registra o custo', async () => {
    const { sender, publish, record } = setup();
    await sender.send(job);
    expect(publish.mock.calls[0]![1]).toContain('Quer: trocar de plano');
    expect(publish.mock.calls[0]![1]).toContain('Contato: Maria');
    expect(record).toHaveBeenCalledOnce();
  });

  it('mesma transferência não publica de novo', async () => {
    const { sender, publish } = setup({ claimed: false });
    await sender.send(job);
    expect(publish).not.toHaveBeenCalled();
  });

  it.each([
    ['portal sem saldo', { balance: 0 }, job],
    ['transferência por falta de crédito', {}, { ...job, reason: 'NO_CREDIT' as const }],
  ])('sem chamar o modelo: %s', async (_name, options, input) => {
    const { sender, publish, summarize } = setup(options);
    await sender.send(input);
    expect(summarize).not.toHaveBeenCalled();
    expect(publish.mock.calls[0]![1]).toContain('- quero trocar de plano');
  });

  it('modelo fora do ar: publica a nota sem IA', async () => {
    const { sender, publish } = setup({ fail: true });
    await sender.send(job);
    expect(publish.mock.calls[0]![1]).toContain('Últimas mensagens do contato');
  });
});

describe('tempo limite do resumo', () => {
  it('modelo que não responde: publica a nota sem IA para não prender a transferência', async () => {
    vi.useFakeTimers();
    const publish = vi.fn().mockResolvedValue(true);
    const sender = new HandoffNoteSender(
      { HANDOFF_NOTE_MODEL: 'modelo' } as Env,
      database([{ locale: 'pt-BR' }], [{ contactName: 'Maria' }]),
      { set: vi.fn().mockResolvedValue('OK') } as never,
      {
        collect: vi.fn().mockResolvedValue({ lines: [{ from: 'contact', text: 'oi' }], tools: [] }),
        summarize: vi.fn(() => new Promise(() => {})),
      } as unknown as HandoffSummarizer,
      { total: vi.fn().mockResolvedValue(10) } as unknown as BalanceReader,
      { record: vi.fn() } as unknown as HandoffNoteUsage,
      { publish } as unknown as HandoffNotePublisher,
    );

    const sent = sender.send(job);
    await vi.advanceTimersByTimeAsync(SUMMARY_TIMEOUT_MS);
    await sent;

    expect(publish.mock.calls[0]![1]).toContain('Últimas mensagens do contato');
    vi.useRealTimers();
  });
});

describe('texto da nota', () => {
  it('segue o idioma do portal e cita as ferramentas sem IA', () => {
    const text = handoffNoteText({
      locale: 'en',
      reason: 'OUT_OF_HOURS',
      contactName: null,
      summary: null,
      transcript: { lines: [], tools: [{ name: 'consultar_cliente', content: 'x' }] },
    });
    expect(text).toContain('Contact: not identified');
    expect(text).toContain('Tools executed: consultar_cliente');
    expect(text).toContain('Transfer reason: outside business hours');
  });
});
