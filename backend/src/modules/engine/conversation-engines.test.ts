import { describe, expect, it, vi } from 'vitest';
import { ConversationEngines } from './conversation-engines';
import { EngineError } from './engine.errors';
import type { EngineInput } from './engine.types';
import type { GptMakerEngine } from './gptmaker.engine';
import { GptMakerEngine as RealGptMakerEngine } from './gptmaker.engine';
import { InternalEngine } from './internal.engine';

const input = (overrides: Partial<EngineInput> = {}): EngineInput => ({
  engine: 'gptmaker',
  tenantId: 't1',
  agentId: 'a1',
  gptmakerAgentId: 'gm-1',
  contextId: 't1:chat1',
  text: 'Oi',
  attachments: [],
  messageId: 'msg:1',
  source: 'channel',
  ...overrides,
});

describe('seletor de motor', () => {
  it('motor gptmaker responde pelo GPTMaker e interno pelo motor próprio', async () => {
    const gptmaker = { reply: vi.fn().mockResolvedValue({ message: 'do gptmaker' }) };
    const internal = { reply: vi.fn().mockResolvedValue({ message: 'do interno' }) };
    const engines = new ConversationEngines(
      gptmaker as unknown as GptMakerEngine,
      internal as unknown as InternalEngine,
    );

    await expect(engines.reply(input())).resolves.toEqual({ message: 'do gptmaker' });
    await expect(
      engines.reply(input({ engine: 'internal', gptmakerAgentId: null })),
    ).resolves.toEqual({ message: 'do interno' });
    expect(gptmaker.reply).toHaveBeenCalledTimes(1);
    expect(internal.reply).toHaveBeenCalledTimes(1);
  });
});

describe('motor do GPTMaker', () => {
  const sendMessage = vi.fn().mockResolvedValue({ message: 'Olá' });
  const engine = new RealGptMakerEngine({ sendMessage } as never);

  it('texto vira prompt no contexto do diálogo, com o nome do cliente', async () => {
    await engine.reply(input({ chatName: 'Maria' }));
    expect(sendMessage).toHaveBeenCalledWith('gm-1', {
      contextId: 't1:chat1',
      chatName: 'Maria',
      prompt: 'Oi',
    });
  });

  it.each([
    ['image', { image: 'https://x/a.png', prompt: 'Oi' }],
    ['video', { video: 'https://x/a.png', prompt: 'Oi' }],
    ['document', { document: 'https://x/a.png', prompt: 'Oi' }],
    ['audio', { audio: 'https://x/a.png' }],
  ] as const)('anexo %s vai na variante do tipo', (kind, expected) => {
    const request = engine.buildRequest(input({ attachments: [{ kind, url: 'https://x/a.png' }] }));
    expect(request).toEqual({ contextId: 't1:chat1', ...expected });
  });

  it('sem texto nem anexo ⇒ null, sem chamar o GPTMaker', async () => {
    sendMessage.mockClear();
    await expect(engine.reply(input({ text: '   ' }))).resolves.toBeNull();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('agente sem id no GPTMaker ⇒ erro de configuração permanente', async () => {
    await expect(engine.reply(input({ gptmakerAgentId: null }))).rejects.toBeInstanceOf(
      EngineError,
    );
  });
});
