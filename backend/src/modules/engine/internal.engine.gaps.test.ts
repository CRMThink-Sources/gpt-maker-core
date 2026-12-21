import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage, ChatToolCall } from '../models';
import { OpenRouterChatError } from '../models';
import type { KnowledgeProvider, KnowledgeResult } from '../knowledge';
import { InternalEngine } from './internal.engine';
import type { EngineInput } from './engine.types';
import {
  GAP_TOOL_NAME,
  type EngineToolbox,
  type GapRecorder,
  type ToolOffer,
  type ToolRunResult,
} from './internal-extensions';
import { GAP_RULE, TOOL_RESULT_RULE } from './internal-prompt';

const TENANT = 't1';
const QUESTION = 'Vocês entregam em Manaus?';

const gapTool = {
  type: 'function' as const,
  function: { name: GAP_TOOL_NAME, description: '', parameters: {} },
};
const otherTool = {
  type: 'function' as const,
  function: { name: 'registrar_pedido', description: '', parameters: {} },
};

const input = (over: Partial<EngineInput> = {}): EngineInput =>
  ({
    tenantId: TENANT,
    agentId: 'a1',
    contextId: `${TENANT}:chat12`,
    messageId: 'm1',
    text: QUESTION,
    attachments: [],
    source: 'channel',
    ...over,
  }) as EngineInput;

const gapCall = (question: string, id = 'g1'): ChatToolCall => ({
  id,
  type: 'function',
  function: { name: GAP_TOOL_NAME, arguments: JSON.stringify({ pergunta: question }) },
});

const GAP_RUN = (call: ChatToolCall): ToolRunResult => {
  const question = (JSON.parse(call.function.arguments) as { pergunta: string }).pergunta;
  return {
    content: 'Registrado.',
    reusable: false,
    gap: { question },
    trace: {
      kind: 'internal',
      name: GAP_TOOL_NAME,
      outcome: 'ok',
      durationMs: 1,
      args: call.function.arguments,
      output: 'Registrado.',
      detail: null,
    },
  };
};

const NO_MATCH: KnowledgeResult = {
  snippets: [],
  sources: [],
  lookup: { limit: 0.5, nearest: 0.9, empty: 'ABOVE_LIMIT' },
};
const WITH_MATCH: KnowledgeResult = {
  snippets: ['Frete grátis acima de R$ 200.'],
  sources: [{ trainingId: 'tr1', distance: 0.3, origin: 'VECTOR', content: 'Frete grátis' }],
  lookup: { limit: 0.5, nearest: 0.3, empty: null },
};

function build(opts: {
  tools?: (typeof gapTool)[];
  lacksTools?: boolean;
  knowledge?: KnowledgeResult;
  completions: (
    { content: string | null; toolCalls?: ChatToolCall[] } | { error: OpenRouterChatError }
  )[];
  recorder?: GapRecorder;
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
      model: {
        provider: 'openrouter',
        openrouterModelId: 'x/y',
        contextLength: 32000,
        supportsTools: opts.lacksTools ? false : null,
      },
    },
  ];
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'from', 'innerJoin', 'where']) chain[m] = () => chain;
  chain.limit = async () => found;
  const requests: { messages: ChatMessage[]; tools?: unknown }[] = [];
  const queue = [...opts.completions];
  const chat = {
    complete: vi.fn(async (req: { messages: ChatMessage[]; tools?: unknown }) => {
      requests.push({ messages: [...req.messages], tools: req.tools });
      const next = queue.shift()!;
      if ('error' in next) throw next.error;
      return {
        content: next.content,
        toolCalls: next.toolCalls ?? [],
        finishReason: 'stop',
        usage: { promptTokens: 1, completionTokens: 1, reportedCostUsd: null },
      };
    }),
  };
  const history = {
    sessionStart: async () => null,
    lastAssistantMessage: async () => null,
    loadToolResults: async () => [],
    load: async () => [],
    hasMessages: async () => true,
    append: async (_t: string, _a: string, _c: string, rows: { role: string }[]) =>
      rows.map((r, i) => ({ ...r, id: `row${i}` })),
    saveContactName: async () => undefined,
  };
  const offersSeen: EngineInput[] = [];
  const toolbox: EngineToolbox = {
    definitions: async () => opts.tools ?? [gapTool],
    offers: async (seen): Promise<ToolOffer[]> => {
      offersSeen.push(seen);
      return (opts.tools ?? [gapTool]).map((tool) => ({ tool }));
    },
    run: vi.fn(async (call) => GAP_RUN(call)),
  };
  const knowledge: KnowledgeProvider = {
    search: async () => opts.knowledge ?? NO_MATCH,
  } as KnowledgeProvider;
  const engine = new InternalEngine(
    chain as never,
    history as never,
    chat as never,
    { admit: async () => ({ allowed: true }) } as never,
    { ENGINE_MAX_OUTPUT_TOKENS: 1000, ENGINE_MAX_TOOL_ROUNDS: 3 } as never,
    knowledge,
    toolbox,
    undefined,
    undefined,
    undefined,
    undefined,
    opts.recorder,
  );
  return { engine, requests, offersSeen };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));
const withGap = [
  { content: null, toolCalls: [gapCall(QUESTION)] },
  { content: 'Não tenho essa informação.' },
];

describe('lacunas registradas pelo modelo', () => {
  it('grava a lacuna depois da resposta, ligada à mensagem do agente, só em conversa real', async () => {
    const record = vi.fn(async () => undefined);
    const { engine } = build({ completions: withGap, recorder: { record } });

    const reply = await engine.reply(input());
    await flush();

    expect(reply?.message).toBe('Não tenho essa informação.');
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith({
      tenantId: TENANT,
      agentId: 'a1',
      dialogId: 'chat12',
      messageId: 'row1',
      questions: [QUESTION],
      reason: 'SEM_CONTEUDO',
    });
  });

  it('não grava no chat de teste', async () => {
    const record = vi.fn(async () => undefined);
    const { engine } = build({ completions: withGap, recorder: { record } });

    await engine.reply(input({ source: 'test', contextId: 'teste:abc' }));
    await flush();

    expect(record).not.toHaveBeenCalled();
  });

  it('motivo BUSCA_FRACA quando a busca trouxe trechos e o modelo registrou mesmo assim', async () => {
    const record = vi.fn(async () => undefined);
    const { engine } = build({
      completions: withGap,
      knowledge: WITH_MATCH,
      recorder: { record },
    });

    await engine.reply(input());
    await flush();

    expect(record).toHaveBeenCalledWith(expect.objectContaining({ reason: 'BUSCA_FRACA' }));
  });

  it('motivo SEM_CONTEUDO também quando a busca falhou ou não tinha base', async () => {
    const record = vi.fn(async () => undefined);
    const { engine } = build({
      completions: withGap,
      knowledge: { snippets: [], lookup: { limit: 0.5, nearest: null, empty: 'NONE_INDEXED' } },
      recorder: { record },
    });

    await engine.reply(input());
    await flush();

    expect(record).toHaveBeenCalledWith(expect.objectContaining({ reason: 'SEM_CONTEUDO' }));
  });

  it('junta perguntas repetidas na mesma resposta', async () => {
    const record = vi.fn(async () => undefined);
    const { engine } = build({
      completions: [
        { content: null, toolCalls: [gapCall(QUESTION, 'g1'), gapCall(QUESTION, 'g2')] },
        { content: 'Não tenho essa informação.' },
      ],
      recorder: { record },
    });

    await engine.reply(input());
    await flush();

    expect(record).toHaveBeenCalledWith(expect.objectContaining({ questions: [QUESTION] }));
  });

  it('grava no máximo 3 perguntas por resposta', async () => {
    const record = vi.fn(async () => undefined);
    const { engine } = build({
      completions: [
        {
          content: null,
          toolCalls: [1, 2, 3, 4, 5].map((n) =>
            gapCall(`Pergunta ${n} sobre outro assunto?`, `g${n}`),
          ),
        },
        { content: 'Não tenho essa informação.' },
      ],
      recorder: { record },
    });

    await engine.reply(input());
    await flush();

    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        questions: [1, 2, 3].map((n) => `Pergunta ${n} sobre outro assunto?`),
      }),
    );
  });

  it('falha ao gravar não muda a resposta nem é repetida', async () => {
    const record = vi.fn(async () => {
      throw new Error('banco fora');
    });
    const { engine } = build({ completions: withGap, recorder: { record } });

    const reply = await engine.reply(input());
    await flush();

    expect(reply?.message).toBe('Não tenho essa informação.');
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('resposta sem chamada da ferramenta não grava nada', async () => {
    const record = vi.fn(async () => undefined);
    const { engine } = build({
      completions: [{ content: 'Entregamos, sim!' }],
      knowledge: WITH_MATCH,
      recorder: { record },
    });

    await engine.reply(input());
    await flush();

    expect(record).not.toHaveBeenCalled();
  });
});

describe('oferta da ferramenta de lacuna', () => {
  it('modelo gravado como sem ferramentas avisa o toolbox', async () => {
    const { engine, offersSeen } = build({
      lacksTools: true,
      completions: [{ content: 'Oi!' }],
    });

    await engine.reply(input());

    expect(offersSeen[0]!.modelLacksTools).toBe(true);
  });

  it('modelo comum não leva o aviso', async () => {
    const { engine, offersSeen } = build({ completions: [{ content: 'Oi!' }] });

    await engine.reply(input());

    expect(offersSeen[0]!.modelLacksTools).toBeUndefined();
  });

  it('modelo que recusa ferramentas, com só a de lacuna, responde sem elas', async () => {
    const record = vi.fn(async () => undefined);
    const { engine, requests } = build({
      completions: [
        { error: new OpenRouterChatError('VALIDATION', 'tools não suportado') },
        { content: 'Olá!' },
      ],
      recorder: { record },
    });

    const reply = await engine.reply(input());
    await flush();

    expect(reply?.message).toBe('Olá!');
    expect(requests).toHaveLength(2);
    expect(requests[0]!.tools).toBeDefined();
    expect(requests[1]!.tools).toBeUndefined();
    expect(record).not.toHaveBeenCalled();
  });

  it('modelo que recusa ferramentas com outras ferramentas além da de lacuna ainda falha', async () => {
    const { engine } = build({
      tools: [gapTool, otherTool],
      completions: [{ error: new OpenRouterChatError('VALIDATION', 'tools não suportado') }],
    });

    await expect(engine.reply(input())).rejects.toMatchObject({ kind: 'NOT_CONFIGURED' });
  });
});

describe('prompt com a ferramenta de lacuna', () => {
  it('traz a orientação e não liga o guia de ferramentas quando é a única', async () => {
    const { engine, requests } = build({ completions: [{ content: 'Oi!' }] });

    await engine.reply(input());

    const system = String(requests[0]!.messages[0]!.content);
    expect(system).toContain(GAP_RULE);
    expect(system).not.toContain(TOOL_RESULT_RULE);
  });

  it('com outras ferramentas, mantém a regra de resultado e a orientação da lacuna', async () => {
    const { engine, requests } = build({
      tools: [gapTool, otherTool],
      completions: [{ content: 'Oi!' }],
    });

    await engine.reply(input());

    const system = String(requests[0]!.messages[0]!.content);
    expect(system).toContain(GAP_RULE);
    expect(system).toContain(TOOL_RESULT_RULE);
  });

  it('sem a ferramenta, o prompt não menciona o registro', async () => {
    const { engine, requests } = build({ tools: [otherTool], completions: [{ content: 'Oi!' }] });

    await engine.reply(input());

    expect(String(requests[0]!.messages[0]!.content)).not.toContain(GAP_TOOL_NAME);
  });
});
