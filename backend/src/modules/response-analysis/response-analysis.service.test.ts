import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResponseAnalysisOutput } from '@gptmaker/contracts';
import type { Env } from '../../config/env';
import { configureInternalEngine, OpenRouterChatError } from '../models';
import type { ResponseEvidence } from '../chats';
import { ResponseAnalysisService } from './response-analysis.service';
import type { NewAnalysis, StoredAnalysis } from './response-analysis.repository';

const OUTPUT: ResponseAnalysisOutput = {
  verdict: 'PROBLEM',
  summary: 'Provável falta de instrução.',
  findings: [
    { category: 'TOOL_NOT_CALLED', evidence: 'Nenhuma chamada.', suggestion: 'Cite a ferramenta.' },
  ],
};

const evidence: ResponseEvidence = {
  reply: 'Oi',
  conversation: [{ role: 'CUSTOMER', content: 'Olá' }],
  recorded: true,
  prompt: {
    system: 's',
    truncated: false,
    model: 'm',
    maxTokens: 1,
    historyMessages: 0,
    tools: [],
  },
  knowledge: [],
  tools: [],
  lookup: null,
};

const completion = (content: string | null, cost: number | null = 0.01) => ({
  content,
  toolCalls: [],
  finishReason: 'stop',
  usage: { promptTokens: 100, completionTokens: 20, reportedCostUsd: cost },
});

function setup(options: { credits?: number; balance?: number; apiKey?: string | undefined } = {}) {
  const env = {
    RESPONSE_ANALYSIS_MODEL: 'anthropic/test',
    RESPONSE_ANALYSIS_CREDITS: options.credits ?? 5,
    RESPONSE_ANALYSIS_TENANT_PER_HOUR: 20,
    RESPONSE_ANALYSIS_PLATFORM_RPM: 30,
    OPENROUTER_API_KEY: 'apiKey' in options ? options.apiKey : 'k',
  } as Env;
  const rows: StoredAnalysis[] = [];
  const repository = {
    find: vi.fn(
      async (_t: string, _a: string, message: string, hash: string) =>
        rows.find((r) => r.assistantMessageId === message && r.requestHash === hash) ?? null,
    ),
    list: vi.fn(async () => [...rows].reverse()),
    insert: vi.fn(async (entry: NewAnalysis) => {
      if (
        rows.some(
          (r) =>
            r.assistantMessageId === entry.assistantMessageId &&
            r.requestHash === entry.requestHash,
        )
      ) {
        return null;
      }
      const row = { ...entry, createdAt: new Date('2026-12-10T12:00:00Z') } as StoredAnalysis;
      rows.push(row);
      return row;
    }),
    remove: vi.fn(async (_t: string, id: string) => {
      const at = rows.findIndex((r) => r.id === id);
      if (at >= 0) rows.splice(at, 1);
    }),
  };
  const redisStore = new Map<string, string>();
  const redis = {
    set: vi.fn(async (key: string, value: string) =>
      redisStore.has(key) ? null : (redisStore.set(key, value), 'OK'),
    ),
    // O limite de taxa conta 1; a liberação do travamento só apaga se o dono for o mesmo.
    eval: vi.fn(
      async (script: string, _n: number, key: string, token?: string): Promise<number> => {
        if (!script.includes('"del"')) return 1;
        if (redisStore.get(key) !== token) return 0;
        redisStore.delete(key);
        return 1;
      },
    ),
  };
  const chats = { evidence: vi.fn(async () => evidence) };
  const openrouter = { complete: vi.fn(async () => completion(JSON.stringify(OUTPUT))) };
  const balance = { total: vi.fn(async () => options.balance ?? 100) };
  // Idempotente pela chave, como o razão de verdade.
  const debited = new Set<string>();
  const ledger = {
    debit: vi.fn(async (input: { key: string }) => {
      const applied = !debited.has(input.key);
      debited.add(input.key);
      return { applied, entries: [], balance: { total: 95 } };
    }),
  };
  const alerts = { afterDebit: vi.fn(async () => undefined) };
  const service = new ResponseAnalysisService(
    env,
    redis as never,
    chats as never,
    repository as never,
    openrouter as never,
    balance as never,
    ledger as never,
    alerts as never,
  );
  return {
    service,
    rows,
    repository,
    redis,
    redisStore,
    chats,
    openrouter,
    balance,
    ledger,
    alerts,
    debited,
  };
}

const analyze = (service: ResponseAnalysisService, expectation?: string) =>
  service.analyze('t1', 'a1', 'd1', 'm1', { expectation, locale: 'pt-BR' });

describe('ResponseAnalysisService', () => {
  beforeEach(() => configureInternalEngine(true));

  it('analisa, grava, debita uma vez e entrega o resultado', async () => {
    const { service, rows, ledger, alerts, openrouter } = setup();
    const result = await analyze(service, 'devia consultar o CRM');

    expect(result.reused).toBe(false);
    expect(result.analysis).toMatchObject({
      verdict: 'PROBLEM',
      expectation: 'devia consultar o CRM',
      creditsCharged: 5,
      partial: false,
      truncated: false,
    });
    expect(result.analysis.findings[0]!.category).toBe('TOOL_NOT_CALLED');
    expect(openrouter.complete).toHaveBeenCalledTimes(1);
    expect(openrouter.complete).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'anthropic/test' }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      promptTokens: 100,
      completionTokens: 20,
      model: 'anthropic/test',
    });
    expect(ledger.debit).toHaveBeenCalledTimes(1);
    expect(ledger.debit).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 't1',
        amount: 5,
        refType: 'response_analysis',
        key: `analysis:${rows[0]!.id}`,
      }),
    );
    expect(alerts.afterDebit).toHaveBeenCalled();
  });

  it('a resposta do portal não leva tokens nem custo em dólar', async () => {
    const { service } = setup();
    const { analysis } = await analyze(service);
    expect(analysis).not.toHaveProperty('promptTokens');
    expect(analysis).not.toHaveProperty('reportedCostUsd');
    expect(analysis).not.toHaveProperty('model');
  });

  it('pedido repetido devolve a gravada sem IA e sem cobrança', async () => {
    const { service, openrouter, debited, alerts } = setup();
    await analyze(service, 'a');
    const again = await analyze(service, '  a ');

    expect(again.reused).toBe(true);
    expect(openrouter.complete).toHaveBeenCalledTimes(1);
    // O débito é refeito com a mesma chave (o razão ignora): um lançamento só.
    expect(debited.size).toBe(1);
    expect(alerts.afterDebit).toHaveBeenCalledTimes(1);
  });

  it('outra expectativa é análise nova e cobra de novo', async () => {
    const { service, openrouter, ledger, rows } = setup();
    await analyze(service, 'a');
    await analyze(service, 'b');

    expect(rows).toHaveLength(2);
    expect(openrouter.complete).toHaveBeenCalledTimes(2);
    expect(ledger.debit).toHaveBeenCalledTimes(2);
  });

  it('sem saldo: NO_CREDIT e a IA nem é chamada', async () => {
    const { service, openrouter, ledger } = setup({ balance: 4 });
    await expect(analyze(service)).rejects.toMatchObject({ code: 'NO_CREDIT' });
    expect(openrouter.complete).not.toHaveBeenCalled();
    expect(ledger.debit).not.toHaveBeenCalled();
  });

  it('preço zero: analisa sem conferir saldo nem debitar', async () => {
    const { service, balance, ledger } = setup({ credits: 0, balance: 0 });
    const { analysis } = await analyze(service);
    expect(analysis.creditsCharged).toBe(0);
    expect(balance.total).not.toHaveBeenCalled();
    expect(ledger.debit).not.toHaveBeenCalled();
  });

  it('saída fora do formato: nova tentativa com o erro; válida na segunda, cobra uma vez', async () => {
    const { service, openrouter, ledger, rows } = setup();
    openrouter.complete
      .mockResolvedValueOnce(completion('isto não é json'))
      .mockResolvedValueOnce(completion('```json\n' + JSON.stringify(OUTPUT) + '\n```'));
    const { analysis } = await analyze(service);

    expect(analysis.verdict).toBe('PROBLEM');
    expect(openrouter.complete).toHaveBeenCalledTimes(2);
    const retry = (openrouter.complete.mock.calls as unknown[][])[1]![0] as {
      messages: Array<{ content: string }>;
    };
    expect(retry.messages.at(-1)!.content).toContain('não segue o formato');
    // Os tokens das duas chamadas ficam registrados.
    expect(rows[0]).toMatchObject({ promptTokens: 200, completionTokens: 40 });
    expect(ledger.debit).toHaveBeenCalledTimes(1);
  });

  it('saída inválida duas vezes: ANALYSIS_BAD_OUTPUT, nada gravado nem cobrado', async () => {
    const { service, openrouter, ledger, rows } = setup();
    openrouter.complete.mockResolvedValue(completion('{"verdict":"TALVEZ"}'));
    await expect(analyze(service)).rejects.toMatchObject({ code: 'ANALYSIS_BAD_OUTPUT' });
    expect(rows).toHaveLength(0);
    expect(ledger.debit).not.toHaveBeenCalled();
  });

  it('falha do OpenRouter: ANALYSIS_FAILED sem cobrança', async () => {
    const { service, openrouter, ledger, rows } = setup();
    openrouter.complete.mockRejectedValue(new OpenRouterChatError('UPSTREAM', 'caiu'));
    await expect(analyze(service)).rejects.toMatchObject({ code: 'ANALYSIS_FAILED' });
    expect(rows).toHaveLength(0);
    expect(ledger.debit).not.toHaveBeenCalled();
  });

  it('falha no débito: sem resultado, a linha fica e o retry cobra uma vez só, sem nova IA', async () => {
    const { service, ledger, rows, openrouter, debited } = setup();
    ledger.debit.mockRejectedValueOnce(new Error('conexão perdida depois do commit'));
    await expect(analyze(service)).rejects.toMatchObject({ code: 'ANALYSIS_FAILED' });
    expect(rows).toHaveLength(1);

    const retry = await analyze(service);

    expect(retry.reused).toBe(true);
    expect(openrouter.complete).toHaveBeenCalledTimes(1);
    expect(ledger.debit).toHaveBeenCalledTimes(2);
    expect(ledger.debit.mock.calls[1]![0].key).toBe(ledger.debit.mock.calls[0]![0].key);
    expect(debited.size).toBe(1);
  });

  it('o id da análise é estável: a mesma chave de débito em qualquer tentativa', async () => {
    const a = setup();
    const b = setup();
    await analyze(a.service, 'x');
    await analyze(b.service, 'x');
    expect(a.rows[0]!.id).toBe(b.rows[0]!.id);
    expect(a.rows[0]!.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    await analyze(a.service, 'y');
    expect(a.rows[1]!.id).not.toBe(a.rows[0]!.id);
  });

  it('linha gravada que caiu antes do débito: reabrir cobra o que faltou', async () => {
    const { service, rows, debited } = setup();
    await analyze(service);
    debited.clear(); // como se o processo tivesse caído antes de debitar

    const again = await analyze(service);

    expect(again.reused).toBe(true);
    expect(debited.size).toBe(1);
    expect(rows).toHaveLength(1);
  });

  it('linha gravada ilegível é refeita, sem travar o pedido', async () => {
    const { service, rows, openrouter } = setup();
    await analyze(service);
    rows[0]!.result = '{"formato":"antigo"}';

    const result = await analyze(service);

    expect(result.reused).toBe(false);
    expect(openrouter.complete).toHaveBeenCalledTimes(2);
    expect(rows).toHaveLength(1);
  });

  it('sem saldo não gasta a cota horária', async () => {
    const { service, redis } = setup({ balance: 0 });
    await expect(analyze(service)).rejects.toMatchObject({ code: 'NO_CREDIT' });
    // Só a liberação do travamento usa `eval`; nenhuma vaga do limite foi gasta.
    expect(redis.eval.mock.calls.filter(([script]) => !script.includes('"del"'))).toHaveLength(0);
  });

  it('resposta sem rastro: ANALYSIS_NO_TRACE sem IA nem cobrança', async () => {
    const { service, chats, openrouter } = setup();
    chats.evidence.mockResolvedValue({ ...evidence, recorded: false });
    await expect(analyze(service)).rejects.toMatchObject({ code: 'ANALYSIS_NO_TRACE' });
    expect(openrouter.complete).not.toHaveBeenCalled();
  });

  it('motor interno desligado ou sem chave: ANALYSIS_UNAVAILABLE e estado indisponível', async () => {
    configureInternalEngine(false);
    const off = setup();
    await expect(analyze(off.service)).rejects.toMatchObject({ code: 'ANALYSIS_UNAVAILABLE' });
    expect((await off.service.state('t1', 'a1', 'd1', 'm1')).available).toBe(false);

    configureInternalEngine(true);
    const noKey = setup({ apiKey: undefined });
    await expect(analyze(noKey.service)).rejects.toMatchObject({ code: 'ANALYSIS_UNAVAILABLE' });
  });

  it('pedido igual em andamento: ANALYSIS_IN_PROGRESS sem segunda chamada', async () => {
    const { service, openrouter, redisStore } = setup();
    let release!: () => void;
    openrouter.complete.mockImplementation(
      () => new Promise((resolve) => (release = () => resolve(completion(JSON.stringify(OUTPUT))))),
    );
    const first = analyze(service, 'x');
    await vi.waitFor(() => expect(openrouter.complete).toHaveBeenCalled());

    await expect(analyze(service, 'x')).rejects.toMatchObject({ code: 'ANALYSIS_IN_PROGRESS' });
    release();
    await first;
    expect(openrouter.complete).toHaveBeenCalledTimes(1);
    // O travamento é liberado ao fim, pelo dono.
    expect(redisStore.size).toBe(0);
  });

  it('travamento tomado por outro não é apagado por quem perdeu o dono', async () => {
    const { service, openrouter, redisStore } = setup();
    let release!: () => void;
    openrouter.complete.mockImplementation(
      () => new Promise((resolve) => (release = () => resolve(completion(JSON.stringify(OUTPUT))))),
    );
    const first = analyze(service, 'x');
    await vi.waitFor(() => expect(openrouter.complete).toHaveBeenCalled());
    const [key] = [...redisStore.keys()];
    redisStore.set(key!, 'token-de-outro');

    release();
    await first;

    expect(redisStore.get(key!)).toBe('token-de-outro');
  });

  it('perdeu a corrida na gravação: devolve a vencedora e não cobra', async () => {
    const { service, repository, ledger, rows, debited } = setup();
    repository.insert.mockImplementationOnce(async (entry: NewAnalysis) => {
      rows.push({ ...entry, createdAt: new Date() } as StoredAnalysis);
      return null;
    });
    const result = await analyze(service);
    expect(result.reused).toBe(true);
    // Só o débito idempotente da vencedora; esta execução não cobra por conta própria.
    expect(
      ledger.debit.mock.calls.every(([input]) => input.key === `analysis:${rows[0]!.id}`),
    ).toBe(true);
    expect(debited.size).toBeLessThanOrEqual(1);
  });

  it('limite por cliente esgotado: ANALYSIS_RATE_LIMITED sem IA', async () => {
    const { service, redis, openrouter } = setup();
    redis.eval.mockResolvedValue(21);
    await expect(analyze(service)).rejects.toMatchObject({ code: 'ANALYSIS_RATE_LIMITED' });
    expect(openrouter.complete).not.toHaveBeenCalled();
  });

  it('estado: custo, disponibilidade e análises já feitas', async () => {
    const { service } = setup();
    await analyze(service, 'a');
    await analyze(service, 'b');
    const state = await service.state('t1', 'a1', 'd1', 'm1');
    expect(state).toMatchObject({ available: true, credits: 5 });
    expect(state.items.map((item) => item.expectation)).toEqual(['b', 'a']);
  });

  it('estado e análise conferem o agente e a mensagem antes de tudo (404 do rastro)', async () => {
    const { service, chats } = setup();
    chats.evidence.mockRejectedValue(Object.assign(new Error('x'), { code: 'MESSAGE_NOT_FOUND' }));
    await expect(service.state('t1', 'a1', 'd1', 'm1')).rejects.toMatchObject({
      code: 'MESSAGE_NOT_FOUND',
    });
    await expect(analyze(service)).rejects.toMatchObject({ code: 'MESSAGE_NOT_FOUND' });
  });
});
