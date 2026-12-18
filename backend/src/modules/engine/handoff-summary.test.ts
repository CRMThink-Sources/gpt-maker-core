import { describe, expect, it, vi } from 'vitest';
import type { OpenRouterChatClient } from '../models';
import type { ConversationHistoryService } from './conversation-history.service';
import { HandoffSummarizer } from './handoff-summary';

const usage = { promptTokens: 10, completionTokens: 5, reportedCostUsd: null };

function setup(options: { messages?: { role: string; content: string }[]; content?: string } = {}) {
  const since = new Date('2026-12-17T10:00:00Z');
  const history = {
    sessionStart: vi.fn().mockResolvedValue(since),
    load: vi.fn().mockResolvedValue(options.messages ?? []),
    loadToolResults: vi.fn().mockResolvedValue([]),
  };
  const openrouter = {
    complete: vi.fn().mockResolvedValue({ content: options.content ?? '', usage }),
  };
  const summarizer = new HandoffSummarizer(
    history as unknown as ConversationHistoryService,
    openrouter as unknown as OpenRouterChatClient,
  );
  return { summarizer, history, openrouter, since };
}

const input = { tenantId: 't', agentId: 'a', dialogId: 'chat1', dialogKey: 't:chat1' };

describe('resumo da transferência', () => {
  it('lê só a sessão atual e acrescenta a mensagem barrada', async () => {
    const { summarizer, history, since } = setup();
    const transcript = await summarizer.collect({ ...input, triggerText: 'quero cancelar' });
    expect(history.load).toHaveBeenCalledWith('t', 'a', 't:chat1', expect.any(Number), since);
    expect(transcript.lines).toEqual([{ from: 'contact', text: 'quero cancelar' }]);
  });

  it('não repete a mensagem que já está no histórico', async () => {
    const { summarizer } = setup({
      messages: [
        { role: 'USER', content: 'oi' },
        { role: 'ASSISTANT', content: 'olá' },
      ],
    });
    const transcript = await summarizer.collect({ ...input, triggerText: 'oi' });
    expect(transcript.lines).toHaveLength(2);
  });

  it('devolve o resumo quando a saída segue o formato', async () => {
    const summary = { wants: 'trocar de plano', done: 'consultou', pending: '-' };
    const { summarizer, openrouter } = setup({
      content: `\`\`\`json\n${JSON.stringify(summary)}\n\`\`\``,
    });
    await expect(
      summarizer.summarize({ lines: [], tools: [] }, 'pt-BR', 'modelo'),
    ).resolves.toEqual({ summary, usage });
    expect(openrouter.complete).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'modelo', reasoningEffort: 'low' }),
    );
  });

  it.each(['', 'sem json', '{"wants": "x"}', '{quebrado}'])(
    'saída fora do formato (%j) devolve resumo nulo com o custo',
    async (content) => {
      const { summarizer } = setup({ content });
      await expect(
        summarizer.summarize({ lines: [], tools: [] }, 'pt-BR', 'modelo'),
      ).resolves.toEqual({ summary: null, usage });
    },
  );
});
