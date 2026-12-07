import { describe, expect, it, vi } from 'vitest';
import { OpenRouterEmbeddingsClient } from './openrouter-embeddings.client';
import { OpenRouterEmbeddingsError } from './openrouter-embeddings.errors';

const KEY = 'sk-or-segredo-123';
const DIMS = 4;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const ok = (over: Record<string, unknown> = {}) =>
  json({
    data: [{ index: 0, embedding: [0.1, 0.2, 0.3, 0.4] }],
    usage: { prompt_tokens: 7, cost: 0.0000001 },
    ...over,
  });

function client(
  fetchImpl: typeof fetch,
  over: Partial<ConstructorParameters<typeof OpenRouterEmbeddingsClient>[0]> = {},
) {
  return new OpenRouterEmbeddingsClient({
    baseUrl: 'https://openrouter.test/api/v1/',
    apiKey: KEY,
    model: 'openai/text-embedding-3-small',
    dimensions: DIMS,
    timeoutMs: 200,
    maxAttempts: 2,
    breakerThreshold: 10,
    halfOpenAfterMs: 60_000,
    fetchImpl,
    ...over,
  });
}

const errorOf = async (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: OpenRouterEmbeddingsError) => error,
  );

describe('OpenRouterEmbeddingsClient', () => {
  it('sucesso: envia chave, data_collection=deny e dimensão, e devolve vetores e uso', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(ok());
    const result = await client(fetchImpl as unknown as typeof fetch).embed([
      'Horário de atendimento',
    ]);

    expect(result).toEqual({
      vectors: [[0.1, 0.2, 0.3, 0.4]],
      usage: { promptTokens: 7, reportedCostUsd: 0.0000001 },
    });
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://openrouter.test/api/v1/embeddings');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: 'openai/text-embedding-3-small',
      input: ['Horário de atendimento'],
      dimensions: DIMS,
      provider: { data_collection: 'deny' },
    });
  });

  it('reordena os vetores pelo índice devolvido', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      ok({
        data: [
          { index: 1, embedding: [2, 2, 2, 2] },
          { index: 0, embedding: [1, 1, 1, 1] },
        ],
      }),
    );
    const result = await client(fetchImpl as unknown as typeof fetch).embed(['a', 'b']);
    expect(result.vectors).toEqual([
      [1, 1, 1, 1],
      [2, 2, 2, 2],
    ]);
  });

  it('sem chave: erro permanente, sem chamar a rede', async () => {
    const fetchImpl = vi.fn();
    const error = await errorOf(
      client(fetchImpl as unknown as typeof fetch, { apiKey: undefined }).embed(['x']),
    );
    expect(error?.kind).toBe('UNAUTHORIZED');
    expect(error?.isPermanent).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('texto vazio é recusado antes de chamar a rede', async () => {
    const fetchImpl = vi.fn();
    const error = await errorOf(client(fetchImpl as unknown as typeof fetch).embed(['  ']));
    expect(error?.kind).toBe('VALIDATION');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('vetor de dimensão errada é resposta inválida', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(ok({ data: [{ index: 0, embedding: [0.1, 0.2] }] }));
    const error = await errorOf(client(fetchImpl as unknown as typeof fetch).embed(['x']));
    expect(error?.kind).toBe('INVALID_RESPONSE');
  });

  it('quantidade de vetores diferente da de textos é resposta inválida', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(ok());
    const error = await errorOf(client(fetchImpl as unknown as typeof fetch).embed(['a', 'b']));
    expect(error?.kind).toBe('INVALID_RESPONSE');
  });

  it.each([
    [401, 'UNAUTHORIZED'],
    [402, 'UNAUTHORIZED'],
    [400, 'VALIDATION'],
  ])('status %i é permanente (%s) e não repete', async (status, kind) => {
    const fetchImpl = vi.fn().mockResolvedValue(json({ error: { message: 'recusado' } }, status));
    const error = await errorOf(client(fetchImpl as unknown as typeof fetch).embed(['x']));
    expect(error?.kind).toBe(kind);
    expect(error?.isPermanent).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('falha transitória repete e depois dá certo', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ error: { message: 'fora' } }, 503))
      .mockResolvedValueOnce(ok());
    const result = await client(fetchImpl as unknown as typeof fetch).embed(['x']);
    expect(result.vectors).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('esgota as tentativas em falha transitória', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json({ error: { message: 'limite' } }, 429));
    const error = await errorOf(client(fetchImpl as unknown as typeof fetch).embed(['x']));
    expect(error?.kind).toBe('RATE_LIMITED');
    expect(error?.isTransient).toBe(true);
  });

  it('a chave e o texto nunca aparecem na mensagem de erro', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json({ error: { message: 'ruim' } }, 400));
    const error = await errorOf(
      client(fetchImpl as unknown as typeof fetch).embed(['CPF 123.456.789-00']),
    );
    expect(error?.message).not.toContain(KEY);
    expect(error?.message).not.toContain('123.456.789-00');
  });
});
