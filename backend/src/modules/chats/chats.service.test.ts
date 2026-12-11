import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import type {
  CallPayloadRepository,
  EngineFailureRepository,
  ResponseTraceRepository,
} from '../engine';
import type { ChatsRepository, MessageRow } from './chats.repository';
import { ChatsService } from './chats.service';

const TENANT = randomUUID();
const AGENT = randomUUID();
const env = { ENGINE_HISTORY_RETENTION_DAYS: 90 } as Env;

const message = (over: Partial<MessageRow> & Pick<MessageRow, 'id' | 'role'>): MessageRow => ({
  content: 'texto',
  createdAt: new Date('2026-12-08T12:00:00Z'),
  createdAtText: '2026-12-08 12:00:00+00',
  ...over,
});

function build(
  parts: {
    repository?: Partial<Record<keyof ChatsRepository, unknown>>;
    traces?: Partial<Record<keyof ResponseTraceRepository, unknown>>;
    failures?: Partial<Record<keyof EngineFailureRepository, unknown>>;
    payloads?: Partial<Record<keyof CallPayloadRepository, unknown>>;
  } = {},
) {
  const repository = {
    findAgent: vi.fn().mockResolvedValue({ id: AGENT, provider: 'openrouter' }),
    listDialogs: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    contactNames: vi.fn().mockResolvedValue(new Map()),
    messages: vi.fn().mockResolvedValue({ items: [], nextCursor: null, before: null }),
    hasAssistantMessage: vi.fn().mockResolvedValue(true),
    trainings: vi.fn().mockResolvedValue(new Map()),
    usageOf: vi.fn().mockResolvedValue(null),
    ...parts.repository,
  };
  const traces = {
    withTrace: vi.fn().mockResolvedValue(new Set()),
    findByAssistantMessage: vi.fn().mockResolvedValue(null),
    ...parts.traces,
  };
  const failures = {
    inRange: vi.fn().mockResolvedValue([]),
    ...parts.failures,
  };
  const payloads = {
    find: vi.fn().mockResolvedValue(null),
    ...parts.payloads,
  };
  const service = new ChatsService(
    repository as unknown as ChatsRepository,
    traces as unknown as ResponseTraceRepository,
    failures as unknown as EngineFailureRepository,
    payloads as unknown as CallPayloadRepository,
    env,
  );
  return { service, repository, traces, failures, payloads };
}

const query = { limit: 30 };

describe('acesso ao agente', () => {
  it('agente de outro tenant, inexistente ou removido responde não encontrado', async () => {
    const { service } = build({ repository: { findAgent: vi.fn().mockResolvedValue(undefined) } });

    await expect(service.listDialogs(TENANT, AGENT, query)).rejects.toMatchObject({
      code: 'AGENT_NOT_FOUND',
      status: 404,
    });
  });

  it('id que não é UUID responde não encontrado sem consultar o banco', async () => {
    const { service, repository } = build();

    await expect(service.access(TENANT, 'nao-e-uuid')).rejects.toMatchObject({ status: 404 });
    expect(repository.findAgent).not.toHaveBeenCalled();
  });

  it('agente do GPTMaker: lista vazia marcada como não suportada, sem consultar conversas', async () => {
    const { service, repository } = build({
      repository: { findAgent: vi.fn().mockResolvedValue({ id: AGENT, provider: 'gptmaker' }) },
    });

    const page = await service.listDialogs(TENANT, AGENT, query);

    expect(page).toEqual({ supported: false, retentionDays: 90, items: [], nextCursor: null });
    expect(repository.listDialogs).not.toHaveBeenCalled();
  });

  it('agente do GPTMaker: abrir um diálogo ou o rastro responde não encontrado', async () => {
    const { service } = build({
      repository: { findAgent: vi.fn().mockResolvedValue({ id: AGENT, provider: 'gptmaker' }) },
    });

    await expect(service.messages(TENANT, AGENT, 'chat1', query)).rejects.toMatchObject({
      code: 'CHAT_NOT_FOUND',
    });
    await expect(service.trace(TENANT, AGENT, 'chat1', randomUUID())).rejects.toMatchObject({
      code: 'CHAT_NOT_FOUND',
    });
  });
});

describe('lista de diálogos', () => {
  it('traz o nome do contato quando conhecido e nulo quando não', async () => {
    const { service, repository } = build({
      repository: {
        listDialogs: vi.fn().mockResolvedValue({
          items: [
            {
              dialogId: 'chat12600',
              lastAt: new Date('2026-12-08T12:06:31Z'),
              lastAtText: 'x',
              messageCount: 8,
            },
            {
              dialogId: 'chat9',
              lastAt: new Date('2026-12-07T10:00:00Z'),
              lastAtText: 'y',
              messageCount: 2,
            },
          ],
          nextCursor: 'proximo',
        }),
        contactNames: vi.fn().mockResolvedValue(new Map([['chat12600', 'Maria Souza']])),
      },
    });

    const page = await service.listDialogs(TENANT, AGENT, query);

    expect(page).toEqual({
      supported: true,
      retentionDays: 90,
      items: [
        {
          dialogId: 'chat12600',
          contactName: 'Maria Souza',
          lastMessageAt: '2026-12-08T12:06:31.000Z',
          messageCount: 8,
        },
        {
          dialogId: 'chat9',
          contactName: null,
          lastMessageAt: '2026-12-07T10:00:00.000Z',
          messageCount: 2,
        },
      ],
      nextCursor: 'proximo',
    });
    expect(repository.contactNames).toHaveBeenCalledWith(TENANT, ['chat12600', 'chat9']);
  });

  it('sem conversas a lista é vazia e informa a retenção, não é erro', async () => {
    const { service } = build();

    expect(await service.listDialogs(TENANT, AGENT, query)).toEqual({
      supported: true,
      retentionDays: 90,
      items: [],
      nextCursor: null,
    });
  });
});

describe('mensagens do diálogo', () => {
  it('entrega em ordem cronológica, com o papel da tela e a marca de rastro só onde existe', async () => {
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    const { service, repository, traces } = build({
      repository: {
        // Como lidas do banco: da mais nova para a mais antiga.
        messages: vi.fn().mockResolvedValue({
          items: [
            message({ id: c, role: 'ASSISTANT', content: 'resposta 2' }),
            message({ id: b, role: 'USER', content: 'pergunta 2' }),
            message({ id: a, role: 'ASSISTANT', content: 'resposta 1' }),
          ],
          nextCursor: 'anteriores',
        }),
        contactNames: vi.fn().mockResolvedValue(new Map([['chat1', 'Maria']])),
      },
      traces: { withTrace: vi.fn().mockResolvedValue(new Set([c])) },
    });

    const page = await service.messages(TENANT, AGENT, 'chat1', query);

    expect(page.items.map((m) => [m.content, m.role, m.hasTrace])).toEqual([
      ['resposta 1', 'AGENT', false],
      ['pergunta 2', 'CUSTOMER', false],
      ['resposta 2', 'AGENT', true],
    ]);
    expect(page).toMatchObject({
      dialogId: 'chat1',
      contactName: 'Maria',
      nextCursor: 'anteriores',
    });
    expect(repository.messages).toHaveBeenCalledWith(
      TENANT,
      AGENT,
      `${TENANT}:chat1`,
      30,
      undefined,
    );
    // Só as mensagens do agente são conferidas quanto ao rastro.
    expect(traces.withTrace).toHaveBeenCalledWith(TENANT, AGENT, [c, a]);
  });

  it('diálogo sem mensagens na primeira página responde não encontrado', async () => {
    const { service } = build();

    await expect(
      service.messages(TENANT, AGENT, 'chat-que-nao-existe', query),
    ).rejects.toMatchObject({
      code: 'CHAT_NOT_FOUND',
      status: 404,
    });
  });

  it('página vazia depois do cursor não é erro', async () => {
    const { service } = build();

    const page = await service.messages(TENANT, AGENT, 'chat1', { ...query, cursor: 'c' });

    expect(page.items).toEqual([]);
  });

  it('diálogo de teste do agente não é uma conversa e responde não encontrado', async () => {
    const { service, repository } = build();

    await expect(service.messages(TENANT, AGENT, 't-0123456789', query)).rejects.toMatchObject({
      code: 'CHAT_NOT_FOUND',
    });
    expect(repository.messages).not.toHaveBeenCalled();
  });
});

describe('rastro de uma resposta', () => {
  const messageId = randomUUID();
  const stored = (knowledge: unknown[], tools: unknown[]) => ({
    assistantMessageId: messageId,
    knowledge: JSON.stringify(knowledge),
    tools: JSON.stringify(tools),
  });

  it('mensagem que não é do assistente deste diálogo e agente responde não encontrado', async () => {
    const { service, traces } = build({
      repository: { hasAssistantMessage: vi.fn().mockResolvedValue(false) },
    });

    await expect(service.trace(TENANT, AGENT, 'chat1', messageId)).rejects.toMatchObject({
      code: 'MESSAGE_NOT_FOUND',
      status: 404,
    });
    expect(traces.findByAssistantMessage).not.toHaveBeenCalled();
  });

  it('id de mensagem que não é UUID responde não encontrado', async () => {
    const { service } = build();

    await expect(service.trace(TENANT, AGENT, 'chat1', 'abc')).rejects.toMatchObject({
      code: 'MESSAGE_NOT_FOUND',
    });
  });

  it('sem rastro gravado: recorded falso, para a tela explicar que é anterior ao recurso', async () => {
    const { service } = build();

    expect(await service.trace(TENANT, AGENT, 'chat1', messageId)).toEqual({
      messageId,
      recorded: false,
      knowledge: [],
      tools: [],
      lookup: null,
    });
  });

  it('rastro vazio gravado: recorded verdadeiro com as duas listas vazias', async () => {
    const { service } = build({
      traces: { findByAssistantMessage: vi.fn().mockResolvedValue(stored([], [])) },
    });

    expect(await service.trace(TENANT, AGENT, 'chat1', messageId)).toEqual({
      messageId,
      recorded: true,
      knowledge: [],
      tools: [],
      lookup: null,
    });
  });

  it('o resultado da busca gravado chega à tela; valor inválido vira nulo', async () => {
    const lookup = { limit: 0.6, nearest: 0.68, empty: 'ABOVE_LIMIT' };
    const read = (knowledgeLookup: unknown) =>
      build({
        traces: {
          findByAssistantMessage: vi.fn().mockResolvedValue({ ...stored([], []), knowledgeLookup }),
        },
      }).service.trace(TENANT, AGENT, 'chat1', messageId);

    expect((await read(lookup)).lookup).toEqual(lookup);
    expect((await read({ limit: 'x' })).lookup).toBeNull();
    expect((await read(null)).lookup).toBeNull();
  });

  it('resolve os nomes dos treinamentos uma vez por treinamento e marca o apagado', async () => {
    const trainings = vi
      .fn()
      .mockResolvedValue(
        new Map([['t-1', { type: 'TEXT', documentName: null, url: null, content: 'Horário' }]]),
      );
    const { service } = build({
      repository: { trainings },
      traces: {
        findByAssistantMessage: vi.fn().mockResolvedValue(
          stored(
            [
              { trainingId: 't-1', distance: 0.1, content: 'a', truncated: false },
              { trainingId: 't-1', distance: 0.2, content: 'b', truncated: false },
              { trainingId: 't-2', distance: 0.3, content: 'c', truncated: false },
            ],
            [],
          ),
        ),
      },
    });

    const view = await service.trace(TENANT, AGENT, 'chat1', messageId);

    expect(trainings).toHaveBeenCalledWith(TENANT, AGENT, ['t-1', 't-2']);
    expect(view.knowledge.map((k) => [k.trainingName, k.removed])).toEqual([
      ['Horário', false],
      ['Horário', false],
      [null, true],
    ]);
  });

  it('conteúdo ilegível no banco vira listas vazias, não derruba a tela', async () => {
    const { service } = build({
      traces: {
        findByAssistantMessage: vi.fn().mockResolvedValue({
          assistantMessageId: messageId,
          knowledge: 'lixo',
          tools: '{"a":1}',
        }),
      },
    });

    expect(await service.trace(TENANT, AGENT, 'chat1', messageId)).toMatchObject({
      recorded: true,
      knowledge: [],
      tools: [],
    });
  });
});

describe('prompt enviado (só backoffice)', () => {
  const messageId = randomUUID();
  const promptBlob = JSON.stringify({
    system: 'Você é Ana.',
    truncated: false,
    model: 'openai/modelo',
    maxTokens: 500,
    historyMessages: 2,
    tools: ['registrar_duvida_cea7cc'],
  });
  const withPrompt = (prompt: string | null) => ({
    findByAssistantMessage: vi.fn().mockResolvedValue({
      assistantMessageId: messageId,
      knowledge: '[]',
      tools: '[]',
      prompt,
    }),
  });

  it('o backoffice recebe o prompt e a leitura o pede ao repositório', async () => {
    const { service, traces } = build({ traces: withPrompt(promptBlob) });

    const view = await service.adminTrace(TENANT, AGENT, 'chat1', messageId);

    expect(view.prompt).toEqual({
      system: 'Você é Ana.',
      truncated: false,
      model: 'openai/modelo',
      maxTokens: 500,
      historyMessages: 2,
      tools: ['registrar_duvida_cea7cc'],
    });
    expect(traces.findByAssistantMessage).toHaveBeenCalledWith(TENANT, AGENT, messageId, {
      withPrompt: true,
      withRounds: true,
    });
  });

  it('o portal não pede o prompt ao banco e a resposta não tem o campo', async () => {
    const { service, traces } = build({ traces: withPrompt(promptBlob) });

    const view = await service.trace(TENANT, AGENT, 'chat1', messageId);

    expect(view).not.toHaveProperty('prompt');
    expect(traces.findByAssistantMessage).toHaveBeenCalledWith(TENANT, AGENT, messageId, {
      withPrompt: false,
      withRounds: false,
    });
  });

  it.each([null, 'lixo', '{"system":1}'])(
    'prompt ausente ou ilegível (%j) vira nulo',
    async (raw) => {
      const { service } = build({ traces: withPrompt(raw) });

      expect(await service.adminTrace(TENANT, AGENT, 'chat1', messageId)).toMatchObject({
        recorded: true,
        prompt: null,
      });
    },
  );

  it('sem rastro gravado: recorded falso e prompt nulo', async () => {
    const { service } = build();

    expect(await service.adminTrace(TENANT, AGENT, 'chat1', messageId)).toEqual({
      messageId,
      recorded: false,
      knowledge: [],
      tools: [],
      lookup: null,
      prompt: null,
      usage: null,
      rounds: null,
    });
  });

  it('mensagem de outro agente ou tenant responde 404 e nada é lido', async () => {
    const { service, traces } = build({
      repository: { hasAssistantMessage: vi.fn().mockResolvedValue(false) },
    });

    await expect(service.adminTrace(TENANT, AGENT, 'chat1', messageId)).rejects.toMatchObject({
      code: 'MESSAGE_NOT_FOUND',
      status: 404,
    });
    expect(traces.findByAssistantMessage).not.toHaveBeenCalled();
  });
});

describe('consumo da resposta (só backoffice)', () => {
  const messageId = randomUUID();
  const usage = {
    model: 'anthropic/claude-haiku-5.5',
    promptTokens: 4651,
    completionTokens: 150,
    embeddingTokens: 9,
    estimatedCostUsd: 0.00054,
    reportedCostUsd: 0.00054,
  };
  const withUsage = (usageOf: unknown) =>
    build({
      repository: { usageOf },
      traces: {
        findByAssistantMessage: vi.fn().mockResolvedValue({
          assistantMessageId: messageId,
          messageId: 'chave-do-uso',
          knowledge: '[]',
          tools: '[]',
          knowledgeLookup: null,
        }),
      },
    });

  it('o backoffice recebe o consumo, lido pela chave do rastro, com tenant e agente', async () => {
    const usageOf = vi.fn().mockResolvedValue(usage);
    const { service } = withUsage(usageOf);

    const view = await service.adminTrace(TENANT, AGENT, 'chat1', messageId);

    expect(view.usage).toEqual(usage);
    expect(usageOf).toHaveBeenCalledWith(TENANT, AGENT, 'chave-do-uso');
  });

  it('o portal não lê o consumo e a resposta não tem o campo', async () => {
    const usageOf = vi.fn().mockResolvedValue(usage);
    const { service } = withUsage(usageOf);

    const view = await service.trace(TENANT, AGENT, 'chat1', messageId);

    expect(view).not.toHaveProperty('usage');
    expect(JSON.stringify(view)).not.toContain('claude-haiku');
    expect(usageOf).not.toHaveBeenCalled();
  });

  it('uso ainda não gravado (ou anterior ao recurso): usage nulo, rastro intacto', async () => {
    const { service } = withUsage(vi.fn().mockResolvedValue(null));

    expect(await service.adminTrace(TENANT, AGENT, 'chat1', messageId)).toMatchObject({
      recorded: true,
      usage: null,
    });
  });

  it('sem rastro gravado nem se procura o consumo', async () => {
    const usageOf = vi.fn();
    const { service } = build({ repository: { usageOf } });

    expect(await service.adminTrace(TENANT, AGENT, 'chat1', messageId)).toMatchObject({
      recorded: false,
      usage: null,
    });
    expect(usageOf).not.toHaveBeenCalled();
  });

  it('mensagem de outro agente ou tenant responde 404 e nada é lido', async () => {
    const usageOf = vi.fn();
    const { service } = build({
      repository: { hasAssistantMessage: vi.fn().mockResolvedValue(false), usageOf },
    });

    await expect(service.adminTrace(TENANT, AGENT, 'chat1', messageId)).rejects.toMatchObject({
      code: 'MESSAGE_NOT_FOUND',
    });
    expect(usageOf).not.toHaveBeenCalled();
  });
});

describe('falhas de resposta na lista de mensagens (spec engine-call-trace)', () => {
  const DIALOG = 'chat12600';
  const failure = {
    id: randomUUID(),
    createdAt: new Date('2026-12-08T12:05:00Z'),
    reason: 'EMPTY_RESPONSE' as const,
    attempts: 2,
    rounds: [
      {
        step: 'first' as const,
        finishReason: 'stop',
        promptTokens: 100,
        completionTokens: 2,
        durationMs: 800,
        toolCalls: 0,
      },
    ],
    tools: [
      { kind: 'bitrix' as const, name: 'registrar_x', outcome: 'ok' as const, durationMs: 5 },
    ],
    handedOff: true,
  };
  const withMessage = (over: object = {}) => ({
    repository: {
      messages: vi.fn().mockResolvedValue({
        items: [message({ id: randomUUID(), role: 'USER' })],
        nextCursor: null,
        before: null,
        ...over,
      }),
    },
    failures: { inRange: vi.fn().mockResolvedValue([failure]) },
  });

  it('o portal recebe só a categoria e a transferência, sem código, rodadas nem ferramentas', async () => {
    const { service } = build(withMessage());

    const page = await service.messages(TENANT, AGENT, DIALOG, query);

    expect(page.failures).toEqual([
      {
        id: failure.id,
        createdAt: '2026-12-08T12:05:00.000Z',
        category: 'RESPONSE',
        handedOff: true,
      },
    ]);
    expect(JSON.stringify(page.failures)).not.toContain('EMPTY_RESPONSE');
    expect(JSON.stringify(page.failures)).not.toContain('promptTokens');
  });

  it('o backoffice recebe o detalhe técnico', async () => {
    const { service } = build(withMessage());

    const page = await service.messages(TENANT, AGENT, DIALOG, query, true);

    expect(page.failures[0]!.detail).toMatchObject({
      reason: 'EMPTY_RESPONSE',
      attempts: 2,
      rounds: [{ step: 'first', finishReason: 'stop', completionTokens: 2 }],
      tools: [{ name: 'registrar_x', outcome: 'ok' }],
    });
  });

  it('busca as falhas pelo diálogo do tenant e pelo intervalo da página', async () => {
    const newest = new Date('2026-12-08T12:10:00Z');
    const oldest = new Date('2026-12-08T11:00:00Z');
    const parts = withMessage({
      items: [
        message({ id: randomUUID(), role: 'ASSISTANT', createdAt: newest }),
        message({ id: randomUUID(), role: 'USER', createdAt: oldest }),
      ],
      nextCursor: 'proxima',
      before: '2026-12-08 12:30:00+00',
    });
    const { service, failures } = build(parts);

    await service.messages(TENANT, AGENT, DIALOG, query);

    expect(failures.inRange).toHaveBeenCalledWith(
      TENANT,
      AGENT,
      `${TENANT}:${DIALOG}`,
      oldest,
      new Date('2026-12-08 12:30:00+00'),
    );
  });

  it('última página, sem cursor: sem limites no tempo', async () => {
    const { service, failures } = build(withMessage());

    await service.messages(TENANT, AGENT, DIALOG, query);

    expect(failures.inRange).toHaveBeenCalledWith(TENANT, AGENT, `${TENANT}:${DIALOG}`, null, null);
  });

  it('diálogo sem falhas vem com lista vazia', async () => {
    const { service } = build({
      repository: withMessage().repository,
    });

    expect((await service.messages(TENANT, AGENT, DIALOG, query)).failures).toEqual([]);
  });
});

describe('rodadas no rastro do backoffice', () => {
  const MESSAGE = randomUUID();
  const stored = {
    assistantMessageId: MESSAGE,
    messageId: 'm1',
    knowledge: '[]',
    tools: '[]',
    prompt: null,
    knowledgeLookup: null,
  };
  const rounds = [
    {
      step: 'first',
      finishReason: 'stop',
      promptTokens: 10,
      completionTokens: 5,
      durationMs: 300,
      toolCalls: 0,
    },
  ];

  it('o backoffice recebe as rodadas; o portal não', async () => {
    const found = vi.fn().mockResolvedValue({ ...stored, rounds });
    const { service } = build({ traces: { findByAssistantMessage: found } });

    expect((await service.adminTrace(TENANT, AGENT, 'chat1', MESSAGE)).rounds).toEqual(rounds);
    expect(found).toHaveBeenCalledWith(TENANT, AGENT, MESSAGE, {
      withPrompt: true,
      withRounds: true,
    });
    expect(await service.trace(TENANT, AGENT, 'chat1', MESSAGE)).not.toHaveProperty('rounds');
  });

  it('resposta anterior ao recurso: rodadas nulas, sem zerar números', async () => {
    const { service } = build({
      traces: { findByAssistantMessage: vi.fn().mockResolvedValue({ ...stored, rounds: null }) },
    });

    expect((await service.adminTrace(TENANT, AGENT, 'chat1', MESSAGE)).rounds).toBeNull();
  });
});

describe('conteúdo das chamadas ao modelo (só backoffice)', () => {
  const DIALOG = 'chat12600';
  const MESSAGE = randomUUID();
  const stored = {
    assistantMessageId: MESSAGE,
    messageId: 'engine-msg-1',
    knowledge: '[]',
    tools: '[]',
    prompt: null,
    knowledgeLookup: null,
  };
  const payload = {
    truncated: false,
    errorKind: null,
    request: { model: 'm', messages: [] },
    response: { content: 'oi' },
  };

  it('resposta: lê pelo message_id do motor, sempre pelo tenant e pelo agente', async () => {
    const find = vi.fn().mockResolvedValue(payload);
    const { service } = build({
      traces: { findByAssistantMessage: vi.fn().mockResolvedValue(stored) },
      payloads: { find },
    });

    const view = await service.responseCall(TENANT, AGENT, DIALOG, MESSAGE, 1);

    expect(view).toEqual({ expired: false, ...payload });
    expect(find).toHaveBeenCalledWith(TENANT, AGENT, 'engine-msg-1', 1);
  });

  it('conteúdo apagado ou nunca gravado vem como expirado, sem erro', async () => {
    const { service } = build({
      traces: { findByAssistantMessage: vi.fn().mockResolvedValue(stored) },
    });

    expect(await service.responseCall(TENANT, AGENT, DIALOG, MESSAGE, 0)).toEqual({
      expired: true,
      truncated: false,
      errorKind: null,
      request: null,
      response: null,
    });
  });

  it('posição inválida vem como expirada, sem consultar o banco', async () => {
    const find = vi.fn();
    const { service } = build({
      traces: { findByAssistantMessage: vi.fn().mockResolvedValue(stored) },
      payloads: { find },
    });

    expect((await service.responseCall(TENANT, AGENT, DIALOG, MESSAGE, -1)).expired).toBe(true);
    expect(find).not.toHaveBeenCalled();
  });

  it('mensagem que não é do diálogo responde não encontrada', async () => {
    const { service } = build({
      repository: { hasAssistantMessage: vi.fn().mockResolvedValue(false) },
    });

    await expect(service.responseCall(TENANT, AGENT, DIALOG, MESSAGE, 0)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('falha: liga ao conteúdo pelo message_id gravado na falha', async () => {
    const failureId = randomUUID();
    const find = vi.fn().mockResolvedValue(payload);
    const messageIdOf = vi.fn().mockResolvedValue('engine-msg-9');
    const { service } = build({ payloads: { find }, failures: { messageIdOf } });

    const view = await service.failureCall(TENANT, AGENT, DIALOG, failureId, 2);

    expect(view.expired).toBe(false);
    expect(messageIdOf).toHaveBeenCalledWith(TENANT, AGENT, `${TENANT}:${DIALOG}`, failureId);
    expect(find).toHaveBeenCalledWith(TENANT, AGENT, 'engine-msg-9', 2);
  });

  it('falha de outro diálogo, tenant ou inexistente responde não encontrada', async () => {
    const { service } = build({ failures: { messageIdOf: vi.fn().mockResolvedValue(null) } });

    await expect(service.failureCall(TENANT, AGENT, DIALOG, randomUUID(), 0)).rejects.toMatchObject(
      { code: 'FAILURE_NOT_FOUND', status: 404 },
    );
    await expect(service.failureCall(TENANT, AGENT, DIALOG, 'nao-uuid', 0)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('agente do GPTMaker não tem conteúdo: responde não encontrado', async () => {
    const { service } = build({
      repository: { findAgent: vi.fn().mockResolvedValue({ id: AGENT, provider: 'gptmaker' }) },
    });

    await expect(service.responseCall(TENANT, AGENT, DIALOG, MESSAGE, 0)).rejects.toMatchObject({
      status: 404,
    });
  });
});
