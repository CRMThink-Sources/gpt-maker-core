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
import { OpenRouterError } from './openrouter.errors';
import { type NormalizedOpenRouterModel, normalizeCatalog } from './openrouter.normalize';

export interface OpenRouterClientOptions {
  baseUrl: string;
  timeoutMs: number;
  maxAttempts?: number;
  breakerThreshold?: number;
  halfOpenAfterMs?: number;
  /** Troca o `fetch` global nos testes. */
  fetchImpl?: typeof fetch;
}

/**
 * Cliente do catálogo público do OpenRouter (design D4): retry com backoff exponencial →
 * circuit breaker → timeout por tentativa, como o cliente do GPTMaker. A leitura é idempotente,
 * então qualquer falha transitória pode ser retentada. Sem chave de API nesta etapa.
 */
export class OpenRouterClient {
  private readonly breaker: CircuitBreakerPolicy;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: OpenRouterClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    // Só falha do provedor ou da rede abre o circuito; resposta malformada é outro problema.
    this.breaker = circuitBreaker(
      handleWhen((error) => error instanceof OpenRouterError && error.isTransient),
      {
        halfOpenAfter: options.halfOpenAfterMs ?? 30_000,
        breaker: new ConsecutiveBreaker(options.breakerThreshold ?? 5),
      },
    );
  }

  async listModels(): Promise<NormalizedOpenRouterModel[]> {
    const retryPolicy = retry(
      handleWhen(
        (error) => error instanceof OpenRouterError && error.isTransient && !error.circuitOpen,
      ),
      {
        maxAttempts: (this.options.maxAttempts ?? 3) - 1,
        backoff: new ExponentialBackoff({ initialDelay: 250, maxDelay: 2000 }),
      },
    );
    const timeoutPolicy = timeout(this.options.timeoutMs, TimeoutStrategy.Aggressive);
    try {
      const payload = await retryPolicy.execute(() =>
        this.breaker.execute(() =>
          timeoutPolicy
            .execute(({ signal }) => this.fetchCatalog(signal))
            .catch((error) => {
              throw normalize(error);
            }),
        ),
      );
      return normalizeCatalog(payload);
    } catch (error) {
      throw normalize(error);
    }
  }

  private async fetchCatalog(signal: AbortSignal): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.options.baseUrl.replace(/\/+$/, '')}/models`, {
        headers: { Accept: 'application/json' },
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw new OpenRouterError('UNAVAILABLE', 'tempo de resposta esgotado');
      throw new OpenRouterError('UNAVAILABLE', `falha de rede: ${(error as Error).message}`);
    }
    if (!response.ok) {
      // 4xx no catálogo público não melhora com retry; 429 e 5xx sim.
      const transient = response.status === 429 || response.status >= 500;
      throw new OpenRouterError(
        transient ? 'UNAVAILABLE' : 'INVALID_RESPONSE',
        `catálogo respondeu ${response.status}`,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new OpenRouterError('INVALID_RESPONSE', 'catálogo devolveu um corpo que não é JSON');
    }
  }
}

function normalize(error: unknown): OpenRouterError {
  if (error instanceof OpenRouterError) return error;
  if (isBrokenCircuitError(error)) {
    return new OpenRouterError('UNAVAILABLE', 'circuito aberto após falhas seguidas', true);
  }
  if (isTaskCancelledError(error)) {
    return new OpenRouterError('UNAVAILABLE', 'tempo de resposta esgotado');
  }
  return new OpenRouterError('UNAVAILABLE', `falha inesperada: ${(error as Error)?.message}`);
}
