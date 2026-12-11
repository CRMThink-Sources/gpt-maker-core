import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  responseAnalysisOutputSchema,
  type ResponseAnalysisOutput,
  type ResponseAnalysisRequest,
  type ResponseAnalysisResult,
  type ResponseAnalysisState,
  type ResponseAnalysisView,
} from '@gptmaker/contracts';
import type Redis from 'ioredis';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { RateLimitExceededError, RedisRateLimiter } from '../../shared/redis/rate-limiter';
import { REDIS } from '../../shared/redis/redis.module';
import { BalanceReader, CreditAlerts, LedgerService } from '../billing';
import { ChatsService } from '../chats';
import {
  OpenRouterChatClient,
  OpenRouterChatError,
  isInternalEngineEnabled,
  type ChatMessage,
} from '../models';
import { analysisError } from './analysis-errors';
import {
  buildAnalysisInput,
  expectationHash,
  extractJson,
  normalizeExpectation,
} from './analysis-prompt';
import { ResponseAnalysisRepository, type StoredAnalysis } from './response-analysis.repository';

const TENANT_WINDOW_MS = 60 * 60 * 1000;
const PLATFORM_WINDOW_MS = 10_000;
/** Acima do pior caso da IA (2 rodadas × 2 tentativas × 60 s) mais a espera do limite global. */
const LOCK_TTL_SECONDS = 300;
/** Só apaga o travamento se ainda for o desta execução (ele pode ter expirado e sido tomado). */
const RELEASE_LOCK = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;
/** Tokens de saída pedidos: o JSON é curto, o resto é folga para modelos que raciocinam. */
const MAX_OUTPUT_TOKENS = 4000;

/** Soma das chamadas feitas até a saída válida (a nova tentativa também custa). */
interface Spent {
  promptTokens: number;
  completionTokens: number;
  costUsd: number | null;
}

/**
 * Análise por IA de uma resposta do agente (spec agent-response-analysis). Lê o rastro já gravado,
 * pergunta ao OpenRouter e guarda o diagnóstico; só sugere, nunca altera o agente. Cobra créditos
 * do pacote só depois de uma saída válida (design D5) e devolve a análise gravada, sem IA e sem
 * cobrança, quando o pedido se repete (design D6).
 */
@Injectable()
export class ResponseAnalysisService {
  private readonly logger = new Logger(ResponseAnalysisService.name);
  private readonly platformLimiter: RedisRateLimiter;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly chats: ChatsService,
    private readonly repository: ResponseAnalysisRepository,
    private readonly openrouter: OpenRouterChatClient,
    private readonly balance: BalanceReader,
    private readonly ledger: LedgerService,
    private readonly alerts: CreditAlerts,
  ) {
    this.platformLimiter = new RedisRateLimiter(redis, {
      name: 'response-analysis:platform',
      perSecond: Math.max(
        1,
        Math.floor((env.RESPONSE_ANALYSIS_PLATFORM_RPM * PLATFORM_WINDOW_MS) / 60_000),
      ),
      windowMs: PLATFORM_WINDOW_MS,
      maxWaitMs: PLATFORM_WINDOW_MS,
    });
  }

  private get available(): boolean {
    return isInternalEngineEnabled() && Boolean(this.env.OPENROUTER_API_KEY);
  }

  /** O que a tela precisa para mostrar o botão e as análises já feitas. */
  async state(
    tenantId: string,
    agentId: string,
    dialogId: string,
    messageId: string,
  ): Promise<ResponseAnalysisState> {
    // Confere agente, diálogo e mensagem (404 igual ao rastro) antes de ler as análises.
    await this.chats.evidence(tenantId, agentId, dialogId, messageId);
    const rows = await this.repository.list(tenantId, agentId, messageId);
    return {
      available: this.available,
      credits: this.env.RESPONSE_ANALYSIS_CREDITS,
      items: rows.flatMap((row) => {
        const view = toView(row);
        return view ? [view] : [];
      }),
    };
  }

  async analyze(
    tenantId: string,
    agentId: string,
    dialogId: string,
    messageId: string,
    request: ResponseAnalysisRequest,
  ): Promise<ResponseAnalysisResult> {
    if (!this.available) throw analysisError('ANALYSIS_UNAVAILABLE');
    const evidence = await this.chats.evidence(tenantId, agentId, dialogId, messageId);
    if (!evidence.recorded) throw analysisError('ANALYSIS_NO_TRACE');

    const hash = expectationHash(request.expectation);
    const reopened = await this.reopen(tenantId, agentId, messageId, hash);
    if (reopened) return reopened;

    // Um pedido igual em andamento (outra aba, clique duplo) não gera segunda chamada nem cobrança.
    const lockKey = `response-analysis:lock:${tenantId}:${messageId}:${hash}`;
    const token = randomUUID();
    const locked = await this.redis.set(lockKey, token, 'EX', LOCK_TTL_SECONDS, 'NX');
    if (locked === null) throw analysisError('ANALYSIS_IN_PROGRESS');
    try {
      // Quem tinha o travamento pode ter acabado de gravar: confere de novo antes de gastar IA.
      const again = await this.reopen(tenantId, agentId, messageId, hash);
      if (again) return again;
      return await this.create(tenantId, agentId, messageId, hash, evidence, request);
    } finally {
      await this.redis.eval(RELEASE_LOCK, 1, lockKey, token).catch(() => undefined);
    }
  }

  /**
   * Análise já gravada para a mesma resposta e expectativa: devolve-a sem IA. O débito é repetido
   * com a mesma chave (idempotente): se a execução anterior caiu entre gravar e debitar, cobra
   * agora; se já cobrou, não faz nada. Linha ilegível (formato antigo) é refeita (design D6).
   */
  private async reopen(
    tenantId: string,
    agentId: string,
    messageId: string,
    hash: string,
  ): Promise<ResponseAnalysisResult | null> {
    const existing = await this.repository.find(tenantId, agentId, messageId, hash);
    if (!existing) return null;
    const view = toView(existing);
    if (!view) {
      await this.repository.remove(tenantId, existing.id);
      return null;
    }
    await this.settle(tenantId, agentId, existing);
    return { analysis: view, reused: true };
  }

  /** Débito da análise gravada; se falhar, a linha fica e o próximo pedido tenta de novo. */
  private async settle(tenantId: string, agentId: string, row: StoredAnalysis): Promise<void> {
    try {
      await this.charge(tenantId, agentId, row.id, row.creditsCharged);
    } catch (error) {
      // O erro pode ter vindo depois de o razão gravar: apagar a linha cobraria de novo no retry.
      this.logger.error(
        { alert: true, err: error, tenantId, analysisId: row.id },
        'débito da análise de resposta falhou; sem resultado',
      );
      throw analysisError('ANALYSIS_FAILED');
    }
  }

  private async create(
    tenantId: string,
    agentId: string,
    messageId: string,
    hash: string,
    evidence: Awaited<ReturnType<ChatsService['evidence']>>,
    request: ResponseAnalysisRequest,
  ): Promise<ResponseAnalysisResult> {
    const credits = this.env.RESPONSE_ANALYSIS_CREDITS;
    // O saldo vem antes do limite: quem está sem crédito não gasta a cota horária.
    if (credits > 0 && (await this.balance.total(tenantId)) < credits) {
      throw analysisError('NO_CREDIT');
    }
    await this.tenantLimit(tenantId);
    await this.platformSlot();

    const input = buildAnalysisInput(evidence, request.expectation, request.locale ?? 'pt-BR');
    const { output, spent } = await this.ask(tenantId, input.messages);

    const expectation = normalizeExpectation(request.expectation);
    const stored = await this.repository.insert({
      // Determinístico: o retry de um pedido que falhou no débito reaproveita a mesma chave.
      id: analysisId(tenantId, messageId, hash),
      tenantId,
      agentId,
      assistantMessageId: messageId,
      requestHash: hash,
      expectation: expectation || null,
      result: JSON.stringify(output),
      model: this.env.RESPONSE_ANALYSIS_MODEL,
      promptTokens: spent.promptTokens,
      completionTokens: spent.completionTokens,
      reportedCostUsd: spent.costUsd === null ? null : String(spent.costUsd),
      creditsCharged: credits,
      partial: input.partial,
      truncated: input.truncated,
    });
    if (!stored) {
      // Outra execução gravou primeiro: devolve a dela (e garante o débito dela).
      const winner = await this.reopen(tenantId, agentId, messageId, hash);
      if (winner) return winner;
      throw analysisError('ANALYSIS_FAILED');
    }

    await this.settle(tenantId, agentId, stored);
    const view = toView(stored);
    if (!view) throw analysisError('ANALYSIS_FAILED');
    return { analysis: view, reused: false };
  }

  /** Chama o modelo e valida a saída; fora do formato, uma nova tentativa com o erro (design D3). */
  private async ask(
    tenantId: string,
    messages: ChatMessage[],
  ): Promise<{ output: ResponseAnalysisOutput; spent: Spent }> {
    const spent: Spent = { promptTokens: 0, completionTokens: 0, costUsd: null };
    let conversation = messages;
    for (let attempt = 1; ; attempt++) {
      let content: string;
      try {
        const completion = await this.openrouter.complete({
          model: this.env.RESPONSE_ANALYSIS_MODEL,
          messages: conversation,
          maxTokens: MAX_OUTPUT_TOKENS,
        });
        spent.promptTokens += completion.usage.promptTokens;
        spent.completionTokens += completion.usage.completionTokens;
        if (completion.usage.reportedCostUsd !== null) {
          spent.costUsd = (spent.costUsd ?? 0) + completion.usage.reportedCostUsd;
        }
        content = completion.content ?? '';
      } catch (error) {
        this.logger.warn(
          { tenantId, kind: error instanceof OpenRouterChatError ? error.kind : 'unknown' },
          'chamada da análise de resposta falhou',
        );
        throw analysisError('ANALYSIS_FAILED');
      }
      const checked = check(content);
      if (checked.ok) return { output: checked.data, spent };
      if (attempt >= 2) {
        this.logger.warn({ tenantId }, 'saída da análise de resposta fora do formato');
        throw analysisError('ANALYSIS_BAD_OUTPUT');
      }
      conversation = [
        ...messages,
        { role: 'assistant', content },
        {
          role: 'user',
          content: `A resposta não segue o formato pedido (${checked.message}). Responda de novo, só com o JSON.`,
        },
      ];
    }
  }

  /** Débito idempotente pela análise; valor zero não lança nada (design D5). */
  private async charge(
    tenantId: string,
    agentId: string,
    analysisId: string,
    credits: number,
  ): Promise<void> {
    if (credits <= 0) return;
    const debit = await this.ledger.debit({
      tenantId,
      key: `analysis:${analysisId}`,
      amount: credits,
      // O razão exige o modelo no débito; a reconciliação só olha os modelos do catálogo.
      modelCode: this.env.RESPONSE_ANALYSIS_MODEL,
      unitCost: credits,
      agentId,
      refType: 'response_analysis',
      refId: analysisId,
      createdBy: 'system:response-analysis',
    });
    if (debit.applied) await this.alerts.afterDebit(tenantId, debit.balance);
  }

  private async tenantLimit(tenantId: string): Promise<void> {
    const limiter = new RedisRateLimiter(this.redis, {
      name: `response-analysis:tenant:${tenantId}`,
      perSecond: this.env.RESPONSE_ANALYSIS_TENANT_PER_HOUR,
      windowMs: TENANT_WINDOW_MS,
      maxWaitMs: 0,
    });
    await this.acquire(limiter);
  }

  private platformSlot(): Promise<void> {
    return this.acquire(this.platformLimiter);
  }

  private async acquire(limiter: RedisRateLimiter): Promise<void> {
    try {
      await limiter.acquire();
    } catch (error) {
      if (error instanceof RateLimitExceededError) throw analysisError('ANALYSIS_RATE_LIMITED');
      throw error;
    }
  }
}

/** UUID estável por (tenant, resposta, expectativa): a chave do débito não muda entre tentativas. */
function analysisId(tenantId: string, messageId: string, hash: string): string {
  const hex = createHash('sha256').update(`${tenantId}:${messageId}:${hash}`).digest('hex');
  // Formato de UUID v5 (versão 5, variante RFC 4122) sobre os 128 primeiros bits do hash.
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

function check(
  content: string,
): { ok: true; data: ResponseAnalysisOutput } | { ok: false; message: string } {
  let json: unknown;
  try {
    json = JSON.parse(extractJson(content));
  } catch {
    return { ok: false, message: 'não é um JSON válido' };
  }
  const parsed = responseAnalysisOutputSchema.safeParse(json);
  if (parsed.success) return { ok: true, data: parsed.data };
  return {
    ok: false,
    message: parsed.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join('.') || 'raiz'}: ${issue.message}`)
      .join('; '),
  };
}

/** Linha gravada → o que o portal vê; resultado ilegível (formato antigo) some da lista. */
function toView(row: StoredAnalysis): ResponseAnalysisView | null {
  let parsed: ResponseAnalysisOutput;
  try {
    const result = responseAnalysisOutputSchema.safeParse(JSON.parse(row.result));
    if (!result.success) return null;
    parsed = result.data;
  } catch {
    return null;
  }
  return {
    id: row.id,
    verdict: parsed.verdict,
    summary: parsed.summary,
    findings: parsed.findings,
    expectation: row.expectation,
    partial: row.partial,
    truncated: row.truncated,
    creditsCharged: row.creditsCharged,
    createdAt: row.createdAt.toISOString(),
  };
}
