import {
  circuitBreaker,
  CircuitBreakerPolicy,
  ConsecutiveBreaker,
  ExponentialBackoff,
  handleWhen,
  isBrokenCircuitError,
  isTaskCancelledError,
  retry,
  timeout,
  TimeoutStrategy,
} from 'cockatiel';
import { z } from 'zod';
import { OpenRouterEmbeddingsError } from './openrouter-embeddings.errors';

export interface EmbeddingResult {
  /** Um vetor por texto enviado, na mesma ordem. */
  vectors: number[][];
  usage: { promptTokens: number; reportedCostUsd: number | null };
}

export interface OpenRouterEmbeddingsClientOptions {
  baseUrl: string;
  /** `undefined` = ambiente sem chave: toda chamada falha com erro permanente claro. */
  apiKey: string | undefined;
  model: string;
  /** Dimensão que a base espera (`vector(1536)`); vetor de outro tamanho é recusado. */
  dimensions: number;
  timeoutMs: number;
  maxAttempts?: number;
  breakerThreshold?: number;
  halfOpenAfterMs?: number;
  /** Troca o `fetch` global nos testes. */
  fetchImpl?: typeof fetch;
}

const responseSchema = z.object({
  data: z.array(
    z.object({ index: z.number().int().nonnegative(), embedding: z.array(z.number()) }),
  ),
  usage: z.object({
    prompt_tokens: z.number().int().nonnegative(),
    cost: z.number().nonnegative().nullish(),
  }),
});

const errorBodySchema = z.object({ error: z.object({ message: z.string() }) });

/**
 * Cliente de `POST /embeddings` do OpenRouter (design D8): retry com backoff só em falha
 * transitória, circuit breaker e timeout por tentativa, como o cliente de chat. Toda chamada envia
 * `provider.data_collection = 'deny'`. O texto só vai no corpo; nunca entra em log nem em erro.
 */
export class OpenRouterEmbeddingsClient {
  private readonly breaker: CircuitBreakerPolicy;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: OpenRouterEmbeddingsClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.breaker = circuitBreaker(
      handleWhen((error) => error instanceof OpenRouterEmbeddingsError && error.isTransient),
      {
        halfOpenAfter: options.halfOpenAfterMs ?? 30_000,
        breaker: new ConsecutiveBreaker(options.breakerThreshold ?? 5),
      },
    );
  }

  get model(): string {
    return this.options.model;
  }

  async embed(texts: string[]): Promise<EmbeddingResult> {
    if (!this.options.apiKey) {
      throw new OpenRouterEmbeddingsError(
        'UNAUTHORIZED',
        'OPENROUTER_API_KEY não configurada neste ambiente',
      );
    }
    if (texts.length === 0 || texts.some((text) => text.trim() === '')) {
      throw new OpenRouterEmbeddingsError('VALIDATION', 'texto vazio não pode virar vetor');
    }
    const retryPolicy = retry(
      handleWhen(
        (error) =>
          error instanceof OpenRouterEmbeddingsError && error.isTransient && !error.circuitOpen,
      ),
      {
        maxAttempts: (this.options.maxAttempts ?? 3) - 1,
        backoff: new ExponentialBackoff({ initialDelay: 500, maxDelay: 3000 }),
      },
    );
    const timeoutPolicy = timeout(this.options.timeoutMs, TimeoutStrategy.Aggressive);
    try {
      const payload = await retryPolicy.execute(() =>
        this.breaker.execute(() =>
          timeoutPolicy
            .execute(({ signal }) => this.post(texts, signal))
            .catch((error) => {
              throw normalize(error);
            }),
        ),
      );
      return this.parse(payload, texts.length);
    } catch (error) {
      throw normalize(error);
    }
  }

  private async post(texts: string[], signal: AbortSignal): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.options.baseUrl.replace(/\/+$/, '')}/embeddings`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: this.options.model,
          input: texts,
          dimensions: this.options.dimensions,
          encoding_format: 'float',
          // Sem retenção nem treino do provedor sobre o conteúdo dos clientes.
          provider: { data_collection: 'deny' },
        }),
        signal,
      });
    } catch (error) {
      if (signal.aborted) {
        throw new OpenRouterEmbeddingsError('TIMEOUT', 'tempo de resposta esgotado');
      }
      throw new OpenRouterEmbeddingsError('UPSTREAM', `falha de rede (${(error as Error).name})`);
    }
    if (!response.ok) throw await statusError(response);
    try {
      return await response.json();
    } catch {
      throw new OpenRouterEmbeddingsError('INVALID_RESPONSE', 'resposta que não é JSON');
    }
  }

  private parse(payload: unknown, expected: number): EmbeddingResult {
    const parsed = responseSchema.safeParse(payload);
    if (!parsed.success || parsed.data.data.length !== expected) {
      throw new OpenRouterEmbeddingsError('INVALID_RESPONSE', 'resposta fora do formato esperado');
    }
    const ordered = [...parsed.data.data].sort((a, b) => a.index - b.index);
    const vectors = ordered.map((item) => item.embedding);
    if (vectors.some((vector) => vector.length !== this.options.dimensions)) {
      throw new OpenRouterEmbeddingsError(
        'INVALID_RESPONSE',
        `vetor com dimensão diferente de ${this.options.dimensions}`,
      );
    }
    return {
      vectors,
      usage: {
        promptTokens: parsed.data.usage.prompt_tokens,
        reportedCostUsd: parsed.data.usage.cost ?? null,
      },
    };
  }
}

async function statusError(response: Response): Promise<OpenRouterEmbeddingsError> {
  const { status } = response;
  // Só a mensagem do provedor; nunca o corpo inteiro.
  let detail = '';
  try {
    const parsed = errorBodySchema.safeParse(await response.json());
    if (parsed.success) detail = `: ${parsed.data.error.message.slice(0, 200)}`;
  } catch {
    // corpo ausente ou ilegível: fica só o status.
  }
  const text = `respondeu ${status}${detail}`;
  if (status === 401 || status === 402 || status === 403) {
    return new OpenRouterEmbeddingsError('UNAUTHORIZED', text, status);
  }
  if (status === 408) return new OpenRouterEmbeddingsError('TIMEOUT', text, status);
  if (status === 429) return new OpenRouterEmbeddingsError('RATE_LIMITED', text, status);
  if (status >= 500) return new OpenRouterEmbeddingsError('UPSTREAM', text, status);
  return new OpenRouterEmbeddingsError('VALIDATION', text, status);
}

function normalize(error: unknown): OpenRouterEmbeddingsError {
  if (error instanceof OpenRouterEmbeddingsError) return error;
  if (isBrokenCircuitError(error)) {
    return new OpenRouterEmbeddingsError(
      'UPSTREAM',
      'circuito aberto após falhas seguidas',
      undefined,
      true,
    );
  }
  if (isTaskCancelledError(error)) {
    return new OpenRouterEmbeddingsError('TIMEOUT', 'tempo de resposta esgotado');
  }
  return new OpenRouterEmbeddingsError('UPSTREAM', `falha inesperada: ${(error as Error)?.name}`);
}
