import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import { DomainError } from '../../shared/http/api-exception.filter';
import type { GapRow, KnowledgeGapsRepository } from './knowledge-gaps.repository';
import { KnowledgeGapsService } from './knowledge-gaps.service';

const TENANT = 't1';
const AGENT = 'a1';
const ENV_ON = {
  DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  ENGINE_GAP_TOOL_ENABLED: true,
  ENGINE_HISTORY_RETENTION_DAYS: 90,
} as Env;

const gap = (over: Partial<GapRow> = {}): GapRow => ({
  id: 'g1',
  tenantId: TENANT,
  agentId: AGENT,
  dialogId: 'chat1',
  messageId: 'm1',
  question: 'Vocês entregam em Manaus?',
  questionKey: 'k1',
  reason: 'SEM_CONTEUDO',
  state: 'PENDENTE',
  trainingId: null,
  createdAt: new Date('2026-12-20T10:00:00Z'),
  lastSeenAt: new Date('2026-12-21T10:00:00Z'),
  resolvedAt: null,
  ...over,
});

function build(opts: { env?: Partial<Env>; agent?: object | null; rows?: GapRow[] } = {}) {
  const rows = opts.rows ?? [];
  const repo = {
    findAgent: vi.fn(async () =>
      opts.agent === null
        ? undefined
        : { id: AGENT, provider: 'openrouter', supportsTools: null, ...opts.agent },
    ),
    upsert: vi.fn(async (_gap: object) => undefined),
    pendingCount: vi.fn(async () => rows.filter((r) => r.state === 'PENDENTE').length),
    list: vi.fn(async (_t: string, _a: string, _s: string, limit: number) => ({
      items: rows.slice(0, limit).map((r) => ({ ...r, lastSeenText: r.lastSeenAt.toISOString() })),
      nextCursor: null,
    })),
    window: vi.fn(async () => rows),
    find: vi.fn(async (_t: string, _a: string, id: string) => rows.find((r) => r.id === id)),
    transition: vi.fn(
      async (
        _t: string,
        _a: string,
        id: string,
        from: string[],
        set: Partial<GapRow>,
      ): Promise<GapRow | undefined> => {
        const row = rows.find((r) => r.id === id);
        return row && from.includes(row.state) ? { ...row, ...set } : undefined;
      },
    ),
    isTextTraining: vi.fn(async (_t: string, _a: string, id: string) => id === 'tr1'),
    existingTrainings: vi.fn(async (_t: string, _a: string, ids: string[]) => new Set(ids)),
    existingDialogs: vi.fn(async (_t: string, _a: string, ids: string[]) => new Set(ids)),
  };
  const service = new KnowledgeGapsService(
    repo as unknown as KnowledgeGapsRepository,
    {
      ...ENV_ON,
      ...opts.env,
    } as Env,
  );
  return { service, repo };
}

const query = { state: 'PENDENTE' as const, limit: 30 };

describe('KnowledgeGapsService.record', () => {
  const entry = {
    tenantId: TENANT,
    agentId: AGENT,
    dialogId: 'chat1',
    messageId: 'm1',
    reason: 'SEM_CONTEUDO' as const,
  };

  it('grava cada pergunta com a chave de deduplicação e o motivo', async () => {
    const { service, repo } = build();

    await service.record({ ...entry, questions: ['Vocês entregam em Manaus?', 'Aceita boleto?'] });

    expect(repo.upsert).toHaveBeenCalledTimes(2);
    expect(repo.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT,
        agentId: AGENT,
        dialogId: 'chat1',
        messageId: 'm1',
        question: 'Vocês entregam em Manaus?',
        reason: 'SEM_CONTEUDO',
        questionKey: expect.any(String),
      }),
    );
  });

  it('a chave não leva o texto da pergunta', async () => {
    const { service, repo } = build();

    await service.record({ ...entry, questions: ['Vocês entregam em Manaus?'] });

    const saved = repo.upsert.mock.calls[0]![0] as unknown as { questionKey: string };
    expect(saved.questionKey.toLowerCase()).not.toContain('manaus');
  });

  it('pula pergunta que só tem pontuação', async () => {
    const { service, repo } = build();

    await service.record({ ...entry, questions: ['???'] });

    expect(repo.upsert).not.toHaveBeenCalled();
  });

  it('falha de uma pergunta não perde as outras', async () => {
    const { service, repo } = build();
    repo.upsert.mockRejectedValueOnce(new Error('banco fora'));

    await expect(
      service.record({ ...entry, questions: ['Primeira?', 'Segunda?'] }),
    ).rejects.toThrow('banco fora');
    expect(repo.upsert).toHaveBeenCalledTimes(2);
  });

  it('falha do banco sobe para quem chamou, sem texto na mensagem', async () => {
    const { service, repo } = build();
    repo.upsert.mockRejectedValueOnce(new Error('banco fora'));

    await expect(
      service.record({ ...entry, questions: ['Vocês entregam em Manaus?'] }),
    ).rejects.toThrow('banco fora');
  });
});

describe('KnowledgeGapsService.list', () => {
  it('agente inexistente ou de outro tenant responde 404', async () => {
    const { service } = build({ agent: null });

    await expect(service.list(TENANT, AGENT, query)).rejects.toMatchObject({
      status: 404,
      code: 'AGENT_NOT_FOUND',
    });
  });

  it('agente de motor GPTMaker responde 404', async () => {
    const { service } = build({ agent: { provider: 'gptmaker' } });

    await expect(service.list(TENANT, AGENT, query)).rejects.toBeInstanceOf(DomainError);
  });

  it.each([
    ['ativo', {}, {}, 'ACTIVE'],
    ['chave desligada', {}, { ENGINE_GAP_TOOL_ENABLED: false }, 'DISABLED'],
    ['modelo sem ferramentas', { supportsTools: false }, {}, 'MODEL_WITHOUT_TOOLS'],
    ['capacidade desconhecida', { supportsTools: null }, {}, 'ACTIVE'],
  ])('registro %s', async (_name, agent, env, expected) => {
    const { service } = build({ agent, env });

    expect((await service.list(TENANT, AGENT, query)).recording).toBe(expected);
  });

  it('traz o contador de pendentes, a existência da conversa e do treinamento', async () => {
    const rows = [
      gap({ id: 'g1' }),
      gap({ id: 'g2', state: 'RESOLVIDA', trainingId: 'tr9', dialogId: 'chat2' }),
    ];
    const { service, repo } = build({ rows });
    repo.existingTrainings.mockResolvedValue(new Set());
    repo.existingDialogs.mockResolvedValue(new Set(['chat1']));

    const page = await service.list(TENANT, AGENT, { ...query, state: 'TODAS' as never });

    expect(page.pendingCount).toBe(1);
    expect(page.items.map((i) => [i.id, i.dialogAvailable, i.trainingId])).toEqual([
      ['g1', true, null],
      ['g2', false, null],
    ]);
  });

  describe('busca', () => {
    const rows = [
      gap({ id: 'g1', question: 'Vocês entregam em Manaus?' }),
      gap({ id: 'g2', question: 'Aceita boleto parcelado?' }),
      gap({ id: 'g3', question: 'Tem entrega em MANAUS aos sábados?' }),
    ];

    it('ignora maiúsculas e acentos', async () => {
      const { service } = build({ rows });

      const page = await service.list(TENANT, AGENT, { ...query, q: 'Vocês ENTREGAM' });

      expect(page.items.map((i) => i.id)).toEqual(['g1']);
    });

    it('pagina o resultado da busca por posição', async () => {
      const { service } = build({ rows });

      const first = await service.list(TENANT, AGENT, { ...query, q: 'manaus', limit: 1 });
      expect(first.items.map((i) => i.id)).toEqual(['g1']);
      expect(first.nextCursor).not.toBeNull();

      const second = await service.list(TENANT, AGENT, {
        ...query,
        q: 'manaus',
        limit: 1,
        cursor: first.nextCursor!,
      });
      expect(second.items.map((i) => i.id)).toEqual(['g3']);
      expect(second.nextCursor).toBeNull();
    });

    it('avisa quando só as mais recentes foram olhadas', async () => {
      const many = Array.from({ length: 501 }, (_, i) => gap({ id: `g${i}`, question: 'Manaus?' }));
      const { service } = build({ rows: many });

      const page = await service.list(TENANT, AGENT, { ...query, q: 'manaus' });

      expect(page.searchCapped).toBe(true);
    });

    it('sem passar do teto não avisa', async () => {
      const { service } = build({ rows });

      expect((await service.list(TENANT, AGENT, { ...query, q: 'manaus' })).searchCapped).toBe(
        false,
      );
    });
  });
});

describe('KnowledgeGapsService: ignorar, reabrir e resolver', () => {
  it('ignora a pendente', async () => {
    const { service } = build({ rows: [gap()] });

    expect((await service.ignore(TENANT, AGENT, 'g1')).state).toBe('IGNORADA');
  });

  it('ignorar duas vezes é idempotente', async () => {
    const { service, repo } = build({ rows: [gap({ state: 'IGNORADA' })] });

    expect((await service.ignore(TENANT, AGENT, 'g1')).state).toBe('IGNORADA');
    expect(repo.transition).not.toHaveBeenCalled();
  });

  it('não ignora lacuna resolvida', async () => {
    const { service } = build({ rows: [gap({ state: 'RESOLVIDA', trainingId: 'tr1' })] });

    await expect(service.ignore(TENANT, AGENT, 'g1')).rejects.toMatchObject({ status: 409 });
  });

  it('reabre a ignorada e não reabre a resolvida', async () => {
    const ignored = build({ rows: [gap({ state: 'IGNORADA' })] });
    expect((await ignored.service.reopen(TENANT, AGENT, 'g1')).state).toBe('PENDENTE');

    const resolved = build({ rows: [gap({ state: 'RESOLVIDA', trainingId: 'tr1' })] });
    await expect(resolved.service.reopen(TENANT, AGENT, 'g1')).rejects.toMatchObject({
      status: 409,
    });
  });

  it('lacuna de outro agente ou inexistente responde 404', async () => {
    const { service } = build({ rows: [] });

    await expect(service.ignore(TENANT, AGENT, 'nao-existe')).rejects.toMatchObject({
      status: 404,
      code: 'GAP_NOT_FOUND',
    });
  });

  it('resolve ligando ao treinamento de texto e marca a data', async () => {
    const { service } = build({ rows: [gap()] });

    const view = await service.resolve(TENANT, AGENT, 'g1', 'tr1');

    expect(view).toMatchObject({ state: 'RESOLVIDA', trainingId: 'tr1' });
    expect(view.resolvedAt).not.toBeNull();
  });

  it('resolve também a que estava ignorada', async () => {
    const { service } = build({ rows: [gap({ state: 'IGNORADA' })] });

    expect((await service.resolve(TENANT, AGENT, 'g1', 'tr1')).state).toBe('RESOLVIDA');
  });

  it('resolver de novo com o mesmo treinamento é idempotente', async () => {
    const { service, repo } = build({ rows: [gap({ state: 'RESOLVIDA', trainingId: 'tr1' })] });

    expect((await service.resolve(TENANT, AGENT, 'g1', 'tr1')).trainingId).toBe('tr1');
    expect(repo.transition).not.toHaveBeenCalled();
  });

  it('resolver com outro treinamento uma lacuna já resolvida responde 409', async () => {
    const { service, repo } = build({ rows: [gap({ state: 'RESOLVIDA', trainingId: 'tr0' })] });
    repo.isTextTraining.mockResolvedValue(true);

    await expect(service.resolve(TENANT, AGENT, 'g1', 'tr1')).rejects.toMatchObject({
      status: 409,
    });
  });

  it('treinamento alheio ou que não é de texto responde 404 e não muda a lacuna', async () => {
    const { service, repo } = build({ rows: [gap()] });

    await expect(service.resolve(TENANT, AGENT, 'g1', 'tr-de-outro')).rejects.toMatchObject({
      status: 404,
      code: 'TRAINING_NOT_FOUND',
    });
    expect(repo.transition).not.toHaveBeenCalled();
  });

  it('perde a corrida para o mesmo treinamento e devolve o mesmo resultado', async () => {
    const row = gap();
    const { service, repo } = build({ rows: [row] });
    repo.transition.mockResolvedValueOnce(undefined);
    repo.find
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce({ ...row, state: 'RESOLVIDA', trainingId: 'tr1' });

    expect((await service.resolve(TENANT, AGENT, 'g1', 'tr1')).state).toBe('RESOLVIDA');
  });

  it('em agente de outro tenant nenhuma ação encontra a lacuna', async () => {
    const { service } = build({ agent: null, rows: [gap()] });

    await expect(service.ignore('outro', AGENT, 'g1')).rejects.toMatchObject({ status: 404 });
    await expect(service.resolve('outro', AGENT, 'g1', 'tr1')).rejects.toMatchObject({
      status: 404,
    });
  });
});
