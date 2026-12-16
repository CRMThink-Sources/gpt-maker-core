import { describe, expect, it, vi } from 'vitest';
import { OpenRouterChatClient } from './openrouter-chat.client';
import { OpenRouterChatError } from './openrouter-chat.errors';

const KEY = 'sk-or-segredo-123';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const ok = (over: Record<string, unknown> = {}) =>
  json({
    choices: [{ message: { content: 'Olá!' } }],
    usage: { prompt_tokens: 12, completion_tokens: 3, cost: 0.00002 },
    ...over,
  });

function client(
  fetchImpl: typeof fetch,
  over: Partial<ConstructorParameters<typeof OpenRouterChatClient>[0]> = {},
) {
  return new OpenRouterChatClient({
    baseUrl: 'https://openrouter.test/api/v1/',
    apiKey: KEY,
    timeoutMs: 200,
    maxAttempts: 2,
    breakerThreshold: 10,
    halfOpenAfterMs: 60_000,
    fetchImpl,
    ...over,
  });
}

const request = {
  model: 'openai/gpt-4.1-mini',
  messages: [{ role: 'user' as const, content: 'Oi' }],
};

const kindOf = async (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: OpenRouterChatError) => error,
  );

describe('OpenRouterChatClient', () => {
  it('devolve o finish_reason e envia o esforço de raciocínio só quando pedido', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'length', message: { content: '' } }],
          usage: { prompt_tokens: 1, completion_tokens: 2 },
        }),
        { status: 200 },
      ),
    );
    const result = await client(fetchImpl as unknown as typeof fetch).complete({
      ...request,
      reasoningEffort: 'low',
    });
    expect(result.finishReason).toBe('length');
    const body = JSON.parse((fetchImpl.mock.calls[0]![1] as { body: string }).body);
    expect(body.reasoning).toEqual({ effort: 'low' });
  });

  it('sucesso: envia chave, data_collection=deny e devolve mensagem, tokens e custo', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(ok());
    const result = await client(fetchImpl as unknown as typeof fetch).complete({
      ...request,
      maxTokens: 500,
    });

    expect(result).toEqual({
      content: 'Olá!',
      toolCalls: [],
      finishReason: null,
      usage: { promptTokens: 12, completionTokens: 3, reportedCostUsd: 0.00002 },
    });
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://openrouter.test/api/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: 'openai/gpt-4.1-mini',
      max_tokens: 500,
      provider: { data_collection: 'deny' },
    });
  });

  it('custo ausente vira null; tool_calls são devolvidos', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                { id: 'c1', type: 'function', function: { name: 'f', arguments: '{}' } },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
    );
    const result = await client(fetchImpl as unknown as typeof fetch).complete(request);
    expect(result.content).toBeNull();
    expect(result.toolCalls).toHaveLength(1);
    expect(result.usage.reportedCostUsd).toBeNull();
  });

  it.each([
    [400, 'VALIDATION'],
    [422, 'VALIDATION'],
    [401, 'UNAUTHORIZED'],
    [402, 'UNAUTHORIZED'],
    [403, 'UNAUTHORIZED'],
  ] as const)('HTTP %i é permanente (%s) e não repete', async (status, kind) => {
    const fetchImpl = vi.fn().mockResolvedValue(json({ error: { message: 'recusado' } }, status));
    const error = await kindOf(client(fetchImpl as unknown as typeof fetch).complete(request));
    expect(error).toMatchObject({ kind, status });
    expect(error!.isPermanent).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each([
    [429, 'RATE_LIMITED'],
    [500, 'UPSTREAM'],
    [503, 'UPSTREAM'],
    [408, 'TIMEOUT'],
  ] as const)('HTTP %i é transitório (%s) e repete uma vez', async (status, kind) => {
    const fetchImpl = vi.fn().mockResolvedValue(json({}, status));
    const error = await kindOf(client(fetchImpl as unknown as typeof fetch).complete(request));
    expect(error).toMatchObject({ kind });
    expect(error!.isTransient).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('falha transitória seguida de sucesso devolve a resposta', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(json({}, 503)).mockResolvedValueOnce(ok());
    const result = await client(fetchImpl as unknown as typeof fetch).complete(request);
    expect(result.content).toBe('Olá!');
  });

  it('timeout: TIMEOUT transitório', async () => {
    const fetchImpl = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => reject(new Error('abortado')));
        }),
    );
    const error = await kindOf(
      client(fetchImpl as unknown as typeof fetch, { timeoutMs: 30, maxAttempts: 1 }).complete(
        request,
      ),
    );
    expect(error).toMatchObject({ kind: 'TIMEOUT' });
  });

  it.each([
    ['sem choices', { choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 } }],
    ['sem usage', { choices: [{ message: { content: 'x' } }] }],
    [
      'tokens negativos',
      {
        choices: [{ message: { content: 'x' } }],
        usage: { prompt_tokens: -1, completion_tokens: 0 },
      },
    ],
  ])('resposta inválida (%s): INVALID_RESPONSE permanente', async (_nome, body) => {
    const fetchImpl = vi.fn().mockResolvedValue(json(body));
    const error = await kindOf(client(fetchImpl as unknown as typeof fetch).complete(request));
    expect(error).toMatchObject({ kind: 'INVALID_RESPONSE' });
    expect(error!.isPermanent).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('corpo que não é JSON: INVALID_RESPONSE', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('<html>', { status: 200 }));
    const error = await kindOf(client(fetchImpl as unknown as typeof fetch).complete(request));
    expect(error).toMatchObject({ kind: 'INVALID_RESPONSE' });
  });

  it('sem chave configurada: UNAUTHORIZED claro, sem chamar a rede', async () => {
    const fetchImpl = vi.fn();
    const error = await kindOf(
      client(fetchImpl as unknown as typeof fetch, { apiKey: undefined }).complete(request),
    );
    expect(error).toMatchObject({ kind: 'UNAUTHORIZED' });
    expect(error!.message).toContain('OPENROUTER_API_KEY');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('a chave e o conteúdo da conversa nunca aparecem nas mensagens de erro', async () => {
    const cases = [
      json({ error: { message: 'modelo sem suporte' } }, 400),
      json({}, 500),
      json({ choices: [] }),
    ];
    for (const response of cases) {
      const fetchImpl = vi.fn().mockResolvedValue(response.clone());
      const error = await kindOf(
        client(fetchImpl as unknown as typeof fetch, { maxAttempts: 1 }).complete({
          ...request,
          messages: [{ role: 'user', content: 'dado sensível do cliente' }],
        }),
      );
      expect(error!.message).not.toContain(KEY);
      expect(error!.message).not.toContain('dado sensível');
    }
    const networkFail = vi.fn().mockRejectedValue(new Error(`falha com ${KEY}`));
    const error = await kindOf(
      client(networkFail as unknown as typeof fetch, { maxAttempts: 1 }).complete(request),
    );
    expect(error!.message).not.toContain(KEY);
  });

  it('circuito abre após falhas seguidas e deixa de chamar o provedor', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json({}, 500));
    const c = client(fetchImpl as unknown as typeof fetch, { maxAttempts: 1, breakerThreshold: 2 });
    await kindOf(c.complete(request));
    await kindOf(c.complete(request));
    const error = await kindOf(c.complete(request));
    expect(error).toMatchObject({ kind: 'UPSTREAM', circuitOpen: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe('mídia no OpenRouter', () => {
  const media = (body: unknown) => {
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    const client = new OpenRouterChatClient({
      baseUrl: 'https://openrouter.test/api/v1',
      apiKey: 'chave',
      timeoutMs: 1000,
      fetchImpl: (async (url: string, init: RequestInit) => {
        sent.push({ url, body: JSON.parse(init.body as string) });
        return new Response(JSON.stringify(body), { status: 200 });
      }) as unknown as typeof fetch,
    });
    return { client, sent };
  };

  it('transcreve o áudio em base64 sem retenção pelo provedor', async () => {
    const { client, sent } = media({ text: ' oi ', usage: { seconds: 2.5, cost: 0.00002 } });
    const result = await client.transcribe({ model: 'w', audio: Buffer.from('a'), format: 'mp3' });
    expect(result).toEqual({ text: 'oi', seconds: 2.5, costUsd: 0.00002 });
    expect(sent[0]).toEqual({
      url: 'https://openrouter.test/api/v1/audio/transcriptions',
      body: {
        model: 'w',
        input_audio: { data: 'YQ==', format: 'mp3' },
        provider: { data_collection: 'deny' },
      },
    });
  });

  it.each([
    ['com texto', 'Pedido 4821', 'Pedido 4821'],
    ['escaneado, sem texto', '', ''],
  ])('tira marcadores e metadados do PDF %s', async (_case, page, expected) => {
    const part = (text: string) => ({ type: 'text', text });
    const content = [
      part('<file name="a.pdf">'),
      part(`# a.pdf\n## Metadata\n- X=1\n\n## Contents\n### Page 1\n${page}`),
      part('</file>'),
    ];
    const { client, sent } = media({
      choices: [{ message: { annotations: [{ type: 'file', file: { content } }] } }],
      usage: { cost: 0.001 },
    });
    const result = await client.parsePdf({
      model: 'm',
      pdf: Buffer.from('%PDF'),
      fileName: 'a.pdf',
      engine: 'cloudflare-ai',
    });
    expect(result).toEqual({ text: expected, costUsd: 0.001 });
    expect(sent[0]!.body.plugins).toEqual([
      { id: 'file-parser', pdf: { engine: 'cloudflare-ai' } },
    ]);
  });
});
