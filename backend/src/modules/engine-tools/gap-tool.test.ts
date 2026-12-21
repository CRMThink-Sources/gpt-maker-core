import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import type { Database } from '../../shared/database/database.module';
import type { CrmToolsService } from '../crm-tools';
import { GAP_TOOL_NAME, type EngineInput } from '../engine';
import type { ApiIntentionCaller, IntentionRunner } from '../intentions';
import { EngineToolboxService } from './engine-toolbox.service';
import { GAP_REGISTERED, parseGapArguments } from './gap-tool';
import type { ToolCallRepository } from './tool-call.repository';

const TENANT = randomUUID();
const AGENT = randomUUID();
const input = (over: Partial<EngineInput> = {}) =>
  ({
    tenantId: TENANT,
    agentId: AGENT,
    contextId: `${TENANT}:chat1`,
    messageId: 'msg-1',
    source: 'channel',
    ...over,
  }) as EngineInput;

const call = (args: unknown) => ({
  id: 'c1',
  type: 'function' as const,
  function: {
    name: GAP_TOOL_NAME,
    arguments: typeof args === 'string' ? args : JSON.stringify(args),
  },
});

/** Agente sem intenções nem CRM: a ferramenta de lacuna é a única possível. */
function toolbox(flag: boolean | undefined, record = vi.fn(async () => undefined)) {
  const chain = {
    from: () => chain,
    innerJoin: () => chain,
    where: () => chain,
    orderBy: async () => [],
  };
  const service = new EngineToolboxService(
    { select: () => chain } as unknown as Database,
    {} as IntentionRunner,
    {} as ApiIntentionCaller,
    { callerFor: async () => ({ status: 'disabled' }) } as unknown as CrmToolsService,
    { record } as unknown as ToolCallRepository,
    { crm: 20, api: 20, bitrix: 20 },
    undefined,
    flag === undefined ? undefined : ({ ENGINE_GAP_TOOL_ENABLED: flag } as Env),
  );
  return { service, record };
}

describe('parseGapArguments', () => {
  it('aceita a pergunta, aparada e sem espaços repetidos', () => {
    expect(parseGapArguments('{"pergunta":"  Vocês   entregam\\nem Manaus? "}')).toEqual({
      ok: true,
      question: 'Vocês entregam em Manaus?',
    });
  });

  it.each([
    ['vazio', ''],
    ['JSON quebrado', '{pergunta'],
    ['sem o campo', '{}'],
    ['campo que não é texto', '{"pergunta":42}'],
    ['curta demais', '{"pergunta":"oi"}'],
    ['só espaços', '{"pergunta":"     "}'],
    ['longa demais', JSON.stringify({ pergunta: 'x'.repeat(501) })],
    ['lista no lugar do objeto', '["Vocês entregam?"]'],
  ])('recusa argumento %s com texto amigável', (_name, raw) => {
    const parsed = parseGapArguments(raw);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.message).toContain('pergunta');
  });

  it('aceita os limites exatos de 3 e 500 caracteres', () => {
    expect(parseGapArguments(JSON.stringify({ pergunta: 'abc' })).ok).toBe(true);
    expect(parseGapArguments(JSON.stringify({ pergunta: 'x'.repeat(500) })).ok).toBe(true);
  });
});

describe('EngineToolboxService: registrar_lacuna', () => {
  it('é oferecida sem intenções nem CRM quando a chave está ligada', async () => {
    const { service } = toolbox(true);

    const offers = await service.offers(input());

    expect(offers.map((offer) => offer.tool.function.name)).toEqual([GAP_TOOL_NAME]);
    expect(offers[0]!.label).toBeUndefined();
  });

  it.each([
    ['chave desligada', false],
    ['sem ambiente', undefined],
  ])('não é oferecida com %s', async (_name, flag) => {
    const { service } = toolbox(flag);

    expect(await service.offers(input())).toEqual([]);
  });

  it('não é oferecida a modelo gravado como sem ferramentas', async () => {
    const { service } = toolbox(true);

    expect(await service.offers(input({ modelLacksTools: true }))).toEqual([]);
  });

  it('pergunta válida em conversa real devolve confirmação e deixa a lacuna para o motor', async () => {
    const { service } = toolbox(true);

    const result = await service.run(call({ pergunta: 'Vocês entregam em Manaus?' }), input());

    expect(result.content).toBe(GAP_REGISTERED);
    expect(result.gap).toEqual({ question: 'Vocês entregam em Manaus?' });
    expect(result.reusable).toBe(false);
    expect(result.trace).toMatchObject({ kind: 'internal', name: GAP_TOOL_NAME, outcome: 'ok' });
  });

  it('a confirmação não repete a pergunta nem expõe ids', async () => {
    const { service } = toolbox(true);

    const result = await service.run(call({ pergunta: 'Vocês entregam em Manaus?' }), input());

    expect(result.content).not.toContain('Manaus');
    expect(result.content).not.toContain(TENANT);
  });

  it('argumento inválido volta ao modelo como texto e não deixa lacuna', async () => {
    const { service } = toolbox(true);

    const result = await service.run(call({}), input());

    expect(result.gap).toBeUndefined();
    expect(result.content).toContain('pergunta');
    expect(result.trace).toMatchObject({ outcome: 'invalid' });
  });

  it('no chat de teste responde como concluída sem deixar lacuna', async () => {
    const { service } = toolbox(true);

    const result = await service.run(
      call({ pergunta: 'Vocês entregam em Manaus?' }),
      input({ source: 'test' }),
    );

    expect(result.content).toBe(GAP_REGISTERED);
    expect(result.gap).toBeUndefined();
  });

  it('com a chave desligada o nome é tratado como ferramenta inexistente', async () => {
    const { service } = toolbox(false);

    const result = await service.run(call({ pergunta: 'Vocês entregam em Manaus?' }), input());

    expect(result.gap).toBeUndefined();
    expect(result.trace).toMatchObject({ kind: 'unknown', outcome: 'not_found' });
  });

  it('registra a execução como ferramenta interna, sem débito nem argumentos no banco', async () => {
    const { service, record } = toolbox(true);

    await service.run(call({ pergunta: 'Vocês entregam em Manaus?' }), input());
    await new Promise((resolve) => setImmediate(resolve));

    expect(record).toHaveBeenCalledTimes(1);
    const [entry] = record.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(entry).toMatchObject({ kind: 'internal', toolName: GAP_TOOL_NAME, outcome: 'ok' });
    expect(JSON.stringify(entry)).not.toContain('Manaus');
  });
});
