import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OpenRouterChatClient, OpenRouterChatError } from '../../src/modules/models';

/** Servidor HTTP real fazendo o papel do OpenRouter: confere o contrato na rede, não só no mock. */
describe('OpenRouterChatClient contra servidor falso', () => {
  let server: Server;
  let baseUrl: string;
  let received: Array<{ auth?: string; body: Record<string, unknown> }> = [];
  let status = 200;

  const readBody = (req: IncomingMessage) =>
    new Promise<string>((resolve) => {
      let data = '';
      req.on('data', (chunk) => (data += chunk));
      req.on('end', () => resolve(data));
    });

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const body = JSON.parse(await readBody(req)) as Record<string, unknown>;
      received.push({ auth: req.headers.authorization, body });
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(
        status === 200
          ? JSON.stringify({
              choices: [{ message: { content: 'Resposta do modelo' } }],
              usage: { prompt_tokens: 20, completion_tokens: 5, cost: 0.0001 },
            })
          : JSON.stringify({ error: { message: 'chave inválida' } }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });

  beforeEach(() => {
    received = [];
    status = 200;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const client = (apiKey: string | undefined) =>
    new OpenRouterChatClient({ baseUrl, apiKey, timeoutMs: 2000, maxAttempts: 1 });

  it('chama /chat/completions com chave, data_collection=deny e lê o uso', async () => {
    const result = await client('sk-teste').complete({
      model: 'openai/gpt-4.1-mini',
      messages: [{ role: 'user', content: 'Oi' }],
    });

    expect(result).toMatchObject({
      content: 'Resposta do modelo',
      usage: { promptTokens: 20, completionTokens: 5, reportedCostUsd: 0.0001 },
    });
    expect(received).toHaveLength(1);
    expect(received[0]!.auth).toBe('Bearer sk-teste');
    expect(received[0]!.body).toMatchObject({ provider: { data_collection: 'deny' } });
  });

  it('chave recusada pelo provedor: erro permanente sem expor a chave', async () => {
    status = 401;
    const error = await client('sk-teste')
      .complete({ model: 'm', messages: [{ role: 'user', content: 'Oi' }] })
      .catch((e: OpenRouterChatError) => e);
    expect(error).toBeInstanceOf(OpenRouterChatError);
    expect(error).toMatchObject({ kind: 'UNAUTHORIZED', status: 401 });
    expect((error as Error).message).not.toContain('sk-teste');
  });

  it('sem chave: falha permanente clara e o servidor nem é chamado', async () => {
    const error = await client(undefined)
      .complete({ model: 'm', messages: [{ role: 'user', content: 'Oi' }] })
      .catch((e: OpenRouterChatError) => e);
    expect(error).toMatchObject({ kind: 'UNAUTHORIZED' });
    expect(received).toHaveLength(0);
  });
});
