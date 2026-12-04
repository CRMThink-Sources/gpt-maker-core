import { describe, expect, it, vi } from 'vitest';
import { OpenRouterClient } from './openrouter.client';
import { OpenRouterError } from './openrouter.errors';

const catalog = {
  data: [
    {
      id: 'openai/gpt-4.1-mini',
      name: 'GPT-4.1 Mini',
      context_length: 1000,
      pricing: { prompt: '0.0000004', completion: '0.0000016' },
    },
  ],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function client(
  fetchImpl: typeof fetch,
  over: Partial<ConstructorParameters<typeof OpenRouterClient>[0]> = {},
) {
  return new OpenRouterClient({
    baseUrl: 'https://openrouter.test/api/v1/',
    timeoutMs: 200,
    maxAttempts: 2,
    breakerThreshold: 2,
    halfOpenAfterMs: 60_000,
    fetchImpl,
    ...over,
  });
}

describe('OpenRouterClient', () => {
  it('lê o catálogo público sem enviar credencial', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json(catalog));
    const models = await client(fetchImpl as unknown as typeof fetch).listModels();

    expect(models).toHaveLength(1);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://openrouter.test/api/v1/models');
    expect(JSON.stringify(init.headers)).not.toMatch(/authorization/i);
  });

  it('retenta falha transitória e conclui quando o provedor volta', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({}, 503))
      .mockResolvedValueOnce(json(catalog));
    const models = await client(fetchImpl as unknown as typeof fetch).listModels();

    expect(models).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('desiste depois das tentativas e devolve indisponibilidade', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json({}, 502));
    await expect(client(fetchImpl as unknown as typeof fetch).listModels()).rejects.toMatchObject({
      kind: 'UNAVAILABLE',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('não retenta resposta 4xx nem corpo que não é JSON', async () => {
    const notFound = vi.fn().mockResolvedValue(json({}, 404));
    await expect(client(notFound as unknown as typeof fetch).listModels()).rejects.toMatchObject({
      kind: 'INVALID_RESPONSE',
    });
    expect(notFound).toHaveBeenCalledTimes(1);

    const html = vi.fn().mockResolvedValue(new Response('<html>', { status: 200 }));
    await expect(client(html as unknown as typeof fetch).listModels()).rejects.toBeInstanceOf(
      OpenRouterError,
    );
    expect(html).toHaveBeenCalledTimes(1);
  });

  it('trata falha de rede como indisponibilidade', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    await expect(
      client(fetchImpl as unknown as typeof fetch, { maxAttempts: 1 }).listModels(),
    ).rejects.toMatchObject({ kind: 'UNAVAILABLE' });
  });

  it('esgota o tempo quando o provedor não responde', async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    await expect(
      client(fetchImpl as unknown as typeof fetch, { maxAttempts: 1, timeoutMs: 30 }).listModels(),
    ).rejects.toMatchObject({ kind: 'UNAVAILABLE', message: expect.stringContaining('esgotado') });
  });

  it('abre o circuito depois de falhas seguidas e deixa de chamar o provedor', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json({}, 500));
    const c = client(fetchImpl as unknown as typeof fetch, { maxAttempts: 1 });

    await expect(c.listModels()).rejects.toMatchObject({ kind: 'UNAVAILABLE' });
    await expect(c.listModels()).rejects.toMatchObject({ kind: 'UNAVAILABLE' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    await expect(c.listModels()).rejects.toMatchObject({ kind: 'UNAVAILABLE', circuitOpen: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
