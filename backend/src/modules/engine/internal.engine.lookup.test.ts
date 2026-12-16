import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage, ChatToolCall } from '../models';
import { InternalEngine } from './internal.engine';
import type { KnowledgeProvider } from '../knowledge';
import type { EngineInput } from './engine.types';
import type { EngineToolbox, ToolRunResult } from './internal-extensions';

const TENANT = 't1';
const lookupTool = {
  type: 'function' as const,
  function: { name: 'consultar_cliente', description: '', parameters: {} },
};
const otherTool = {
  type: 'function' as const,
  function: { name: 'registrar_pedido', description: '', parameters: {} },
};

const input = (over: Partial<EngineInput> = {}): EngineInput =>
  ({
    tenantId: TENANT,
    agentId: 'a1',
    contextId: `${TENANT}:d1`,
    messageId: 'm1',
    text: 'oi',
    attachments: [],
    source: 'channel',
    ...over,
  }) as EngineInput;

const OK: ToolRunResult = {
  content: '{"cliente":"Maria","referencia":"r1"}',
  reusable: true,
  trace: {
    kind: 'crm',
    name: 'consultar_cliente',
    outcome: 'ok',
    durationMs: 3,
    args: '{}',
    output: '{"cliente":"Maria"}',
    detail: null,
  },
};

function build(opts: {
  tools?: (typeof lookupTool)[];
  hasMessages?: boolean | Error;
  run?: (call: ChatToolCall) => Promise<ToolRunResult>;
  completions?: { content: string | null; toolCalls?: unknown[] }[];
  knowledge?: KnowledgeProvider;
  media?: { process: () => Promise<unknown> };
}) {
  const row = {
    id: 'a1',
    tenantId: TENANT,
    name: 'Ana',
    type: 'SUPPORT',
    communicationType: 'NORMAL',
    behavior: null,
    jobName: null,
    jobSite: null,
    jobDescription: null,
    settings: {},
  };
  const found = [
    {
      agent: row,
      model: { provider: 'openrouter', openrouterModelId: 'x/y', contextLength: 32000 },
    },
  ];
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'from', 'innerJoin', 'where']) chain[m] = () => chain;
  chain.limit = async () => found;
  const requests: { messages: ChatMessage[] }[] = [];
  const completions = [...(opts.completions ?? [{ content: 'Olá, Maria!' }])];
  const chat = {
    complete: vi.fn(async (req: { messages: ChatMessage[] }) => {
      requests.push({ messages: [...req.messages] });
      const next = completions.shift()!;
      return {
        content: next.content,
        toolCalls: next.toolCalls ?? [],
        finishReason: 'stop',
        usage: { promptTokens: 1, completionTokens: 1, reportedCostUsd: null },
      };
    }),
  };
  const append = vi.fn(async (_t: string, _a: string, _c: string, rows: { role: string }[]) =>
    rows.map((r, i) => ({ ...r, id: `row${i}` })),
  );
  const history = {
    sessionStart: async () => null,
    lastAssistantMessage: async () => null,
    loadToolResults: async () => [],
    load: async () => [],
    hasMessages: vi.fn(async () => {
      if (opts.hasMessages instanceof Error) throw opts.hasMessages;
      return opts.hasMessages ?? false;
    }),
    append,
    saveContactName: async () => undefined,
  };
  const run = vi.fn<EngineToolbox['run']>(opts.run ?? (async () => OK));
  const toolbox: EngineToolbox = {
    definitions: async () => opts.tools ?? [lookupTool],
    run,
  };
  const engine = new InternalEngine(
    chain as never,
    history as never,
    chat as never,
    { admit: async () => ({ allowed: true }) } as never,
    { ENGINE_MAX_OUTPUT_TOKENS: 1000, ENGINE_MAX_TOOL_ROUNDS: 3 } as never,
    opts.knowledge,
    toolbox,
    undefined,
    undefined,
    undefined,
    opts.media as never,
  );
  return { engine, run, requests, append, history };
}

describe('consulta do cliente na primeira mensagem', () => {
  it('executa consultar_cliente antes do modelo e entrega o resultado como chamada já respondida', async () => {
    const { engine, run, requests } = build({});
    await engine.reply(input());

    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0].function).toEqual({ name: 'consultar_cliente', arguments: '{}' });
    const roles = requests[0]!.messages.map((m) => m.role);
    expect(roles).toEqual(['system', 'user', 'assistant', 'tool']);
    const tool = requests[0]!.messages[3]!;
    expect(tool).toMatchObject({ role: 'tool', content: OK.content });
  });

  it('grava o resultado no histórico da sessão como linha TOOL', async () => {
    const { engine, append } = build({});
    await engine.reply(input());

    const rows = append.mock.calls[0]![3];
    expect(rows.map((r) => r.role)).toEqual(['USER', 'TOOL', 'ASSISTANT']);
  });

  it('não repete a consulta quando a sessão já tem mensagens', async () => {
    const { engine, run, requests } = build({ hasMessages: true });
    await engine.reply(input());

    expect(run).not.toHaveBeenCalled();
    expect(requests[0]!.messages.map((m) => m.role)).toEqual(['system', 'user']);
  });

  it('chat de teste do agente não dispara a consulta', async () => {
    const { engine, run } = build({});
    await engine.reply(input({ source: 'test', contextId: `${TENANT}:t-0a1b2c3d4e` }));

    expect(run).not.toHaveBeenCalled();
  });

  it('agente sem a ferramenta de CRM não dispara a consulta', async () => {
    const { engine, run } = build({ tools: [otherTool] });
    await engine.reply(input());

    expect(run).not.toHaveBeenCalled();
  });

  it('resultado sem sucesso (limite, falha): o modelo não vê o par e a resposta segue', async () => {
    const { engine, requests, append } = build({
      run: async () => ({ content: 'limite atingido', reusable: false }),
    });
    const reply = await engine.reply(input());

    expect(reply?.message).toBe('Olá, Maria!');
    expect(requests[0]!.messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(append.mock.calls[0]![3].map((r) => r.role)).toEqual(['USER', 'ASSISTANT']);
  });

  it('erro ao consultar não derruba a mensagem', async () => {
    const { engine, requests } = build({
      run: async () => {
        throw new Error('boom');
      },
    });
    const reply = await engine.reply(input());

    expect(reply?.message).toBe('Olá, Maria!');
    expect(requests[0]!.messages.map((m) => m.role)).toEqual(['system', 'user']);
  });

  it('falha ao ler o histórico dispensa a consulta sem derrubar a mensagem', async () => {
    const { engine, run } = build({ hasMessages: new Error('db') });
    const reply = await engine.reply(input());

    expect(run).not.toHaveBeenCalled();
    expect(reply?.message).toBe('Olá, Maria!');
  });

  it('o modelo ainda pode chamar a ferramenta depois da consulta automática', async () => {
    const { engine, run } = build({
      completions: [
        {
          content: null,
          toolCalls: [
            {
              id: 'c1',
              type: 'function',
              function: { name: 'registrar_pedido', arguments: '{}' },
            },
          ],
        },
        { content: 'Pronto!' },
      ],
      tools: [lookupTool, otherTool],
    });
    const reply = await engine.reply(input());

    expect(reply?.message).toBe('Pronto!');
    expect(run.mock.calls.map((c) => c[0].function.name)).toEqual([
      'consultar_cliente',
      'registrar_pedido',
    ]);
  });
});

describe('imagem do texto de treinamento', () => {
  const URL = 'https://api/public/training-images/abc';
  const knowledge: KnowledgeProvider = {
    search: async () => ({
      snippets: ['Tabela de preços'],
      sources: [
        {
          trainingId: 'tr1',
          distance: 0.1,
          content: 'Tabela de preços',
          imageUrl: URL,
          origin: 'VECTOR',
        },
      ],
    }),
  };

  it('envia a imagem do trecho usado e tira o marcador da resposta e do histórico', async () => {
    const { engine, requests, append } = build({
      tools: [],
      knowledge,
      completions: [{ content: 'Segue a tabela.\n[[imagem:1]]' }],
    });

    const reply = await engine.reply(input());

    expect(reply).toMatchObject({ message: 'Segue a tabela.', images: [URL] });
    expect(requests[0]!.messages[0]!.content).toContain('Tabela de preços [[imagem:1]]');
    expect(requests[0]!.messages[0]!.content).not.toContain(URL);
    expect(append.mock.calls[0]![3]).toContainEqual(
      expect.objectContaining({ role: 'ASSISTANT', content: 'Segue a tabela.' }),
    );
  });

  it('não envia imagem quando a resposta não usa o trecho', async () => {
    const { engine } = build({ tools: [], knowledge, completions: [{ content: 'Bom dia!' }] });

    const reply = await engine.reply(input());

    expect(reply?.images).toBeUndefined();
  });

  it('resposta que é só a imagem é entregue', async () => {
    const { engine } = build({
      tools: [],
      knowledge,
      completions: [{ content: '[[imagem:1]]' }],
    });

    const reply = await engine.reply(input());

    expect(reply).toMatchObject({ message: '', images: [URL] });
  });
});

describe('áudio e documento', () => {
  const audio = { kind: 'audio' as const, url: 'https://portal/a', fileName: 'a.mp3' };

  it('responde ao que foi dito no áudio, guarda a transcrição e mede o custo', async () => {
    const { engine, requests, append } = build({
      tools: [],
      media: {
        process: async () => ({
          blocks: ['[Áudio transcrito] quero um orçamento'],
          costUsd: 0.001,
          audioSeconds: 3,
        }),
      },
    });
    const reply = await engine.reply(input({ text: '', attachments: [audio] }));
    expect(requests[0]!.messages.at(-1)).toEqual({
      role: 'user',
      content: '[Áudio transcrito] quero um orçamento',
    });
    expect(append.mock.calls[0]![3]![0]).toMatchObject({
      content: '[Áudio transcrito] quero um orçamento',
    });
    expect(reply?.usage).toMatchObject({ mediaCostUsd: 0.001, audioSeconds: 3 });
  });
});
