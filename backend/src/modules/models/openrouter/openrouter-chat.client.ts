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
import { OpenRouterChatError } from './openrouter-chat.errors';

export interface ChatContentPart {
  type: 'text' | 'image_url';
  text?: string;
  image_url?: { url: string };
}

export interface ChatToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ChatContentPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: ChatToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ChatTool {
  type: 'function';
  function: { name: string; description?: string; parameters: Record<string, unknown> };
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: ChatTool[];
  maxTokens?: number;
  /** Esforço de raciocínio pedido ao provedor (modelos sem raciocínio ignoram). */
  reasoningEffort?: 'low';
}

export interface ChatCompletion {
  content: string | null;
  toolCalls: ChatToolCall[];
  /** `length` = o teto de saída acabou (em modelo de raciocínio, antes do texto). */
  finishReason: string | null;
  usage: { promptTokens: number; completionTokens: number; reportedCostUsd: number | null };
}

export interface OpenRouterChatClientOptions {
  baseUrl: string;
  /** `undefined` = motor sem chave: toda chamada falha com erro permanente claro. */
  apiKey: string | undefined;
  timeoutMs: number;
  maxAttempts?: number;
  breakerThreshold?: number;
  halfOpenAfterMs?: number;
  /** Troca o `fetch` global nos testes. */
  fetchImpl?: typeof fetch;
}

const responseSchema = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z
            .array(
              z.object({
                id: z.string(),
                type: z.literal('function'),
                function: z.object({ name: z.string(), arguments: z.string() }),
              }),
            )
            .nullish(),
        }),
      }),
    )
    .min(1),
  usage: z.object({
    prompt_tokens: z.number().int().nonnegative(),
    completion_tokens: z.number().int().nonnegative(),
    cost: z.number().nonnegative().nullish(),
  }),
});

const errorBodySchema = z.object({ error: z.object({ message: z.string() }) });

/**
 * Cliente de `POST /chat/completions` do OpenRouter (design D5): retry com backoff só em falha
 * transitória, circuit breaker e timeout por tentativa, como os outros clientes. Toda chamada
 * envia `provider.data_collection = 'deny'`. A chave só vai no cabeçalho `Authorization`.
 */
export class OpenRouterChatClient {
  private readonly breaker: CircuitBreakerPolicy;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: OpenRouterChatClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.breaker = circuitBreaker(
      handleWhen((error) => error instanceof OpenRouterChatError && error.isTransient),
      {
        halfOpenAfter: options.halfOpenAfterMs ?? 30_000,
        breaker: new ConsecutiveBreaker(options.breakerThreshold ?? 5),
      },
    );
  }

  async complete(request: ChatRequest): Promise<ChatCompletion> {
    if (!this.options.apiKey) {
      throw new OpenRouterChatError(
        'UNAUTHORIZED',
        'OPENROUTER_API_KEY não configurada neste ambiente',
      );
    }
    const retryPolicy = retry(
      handleWhen(
        (error) => error instanceof OpenRouterChatError && error.isTransient && !error.circuitOpen,
      ),
      {
        maxAttempts: (this.options.maxAttempts ?? 2) - 1,
        backoff: new ExponentialBackoff({ initialDelay: 500, maxDelay: 3000 }),
      },
    );
    const timeoutPolicy = timeout(this.options.timeoutMs, TimeoutStrategy.Aggressive);
    try {
      const payload = await retryPolicy.execute(() =>
        this.breaker.execute(() =>
          timeoutPolicy
            .execute(({ signal }) => this.post(request, signal))
            .catch((error) => {
              throw normalize(error);
            }),
        ),
      );
      return parse(payload);
    } catch (error) {
      throw normalize(error);
    }
  }

  private async post(request: ChatRequest, signal: AbortSignal): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(
        `${this.options.baseUrl.replace(/\/+$/, '')}/chat/completions`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.options.apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            model: request.model,
            messages: request.messages,
            ...(request.tools?.length && { tools: request.tools }),
            ...(request.maxTokens && { max_tokens: request.maxTokens }),
            ...(request.reasoningEffort && { reasoning: { effort: request.reasoningEffort } }),
            // Sem retenção nem treino do provedor sobre as conversas dos clientes.
            provider: { data_collection: 'deny' },
            // Pede o custo real na resposta (usage accounting).
            usage: { include: true },
          }),
          signal,
        },
      );
    } catch (error) {
      if (signal.aborted) throw new OpenRouterChatError('TIMEOUT', 'tempo de resposta esgotado');
      // Mensagem de rede do fetch não carrega cabeçalhos; ainda assim só registramos a categoria.
      throw new OpenRouterChatError('UPSTREAM', `falha de rede (${(error as Error).name})`);
    }
    if (!response.ok) throw await statusError(response);
    try {
      return await response.json();
    } catch {
      throw new OpenRouterChatError('INVALID_RESPONSE', 'resposta que não é JSON');
    }
  }
}

async function statusError(response: Response): Promise<OpenRouterChatError> {
  const { status } = response;
  // Só a mensagem do provedor (ex.: modelo sem suporte a data_collection); nunca o corpo inteiro.
  let detail = '';
  try {
    const parsed = errorBodySchema.safeParse(await response.json());
    if (parsed.success) detail = `: ${parsed.data.error.message.slice(0, 200)}`;
  } catch {
    // corpo ausente ou ilegível: fica só o status.
  }
  const text = `respondeu ${status}${detail}`;
  if (status === 401 || status === 402 || status === 403) {
    return new OpenRouterChatError('UNAUTHORIZED', text, status);
  }
  if (status === 408) return new OpenRouterChatError('TIMEOUT', text, status);
  if (status === 429) return new OpenRouterChatError('RATE_LIMITED', text, status);
  if (status >= 500) return new OpenRouterChatError('UPSTREAM', text, status);
  return new OpenRouterChatError('VALIDATION', text, status);
}

function parse(payload: unknown): ChatCompletion {
  const parsed = responseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new OpenRouterChatError('INVALID_RESPONSE', 'resposta fora do formato esperado');
  }
  const { choices, usage } = parsed.data;
  const message = choices[0]!.message;
  return {
    content: message.content ?? null,
    toolCalls: message.tool_calls ?? [],
    finishReason: choices[0]!.finish_reason ?? null,
    usage: {
      promptTokens: usage.prompt_tokens,
      completionTokens: usage.completion_tokens,
      reportedCostUsd: usage.cost ?? null,
    },
  };
}

function normalize(error: unknown): OpenRouterChatError {
  if (error instanceof OpenRouterChatError) return error;
  if (isBrokenCircuitError(error)) {
    return new OpenRouterChatError(
      'UPSTREAM',
      'circuito aberto após falhas seguidas',
      undefined,
      true,
    );
  }
  if (isTaskCancelledError(error)) {
    return new OpenRouterChatError('TIMEOUT', 'tempo de resposta esgotado');
  }
  return new OpenRouterChatError('UPSTREAM', `falha inesperada: ${(error as Error)?.name}`);
}
