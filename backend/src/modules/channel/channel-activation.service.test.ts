import { describe, expect, it, vi } from 'vitest';
import { DomainError } from '../../shared/http/api-exception.filter';
import { BitrixError, type BitrixClient } from '../bitrix';
import type { AppSession } from '../tenancy';
import type { ChannelAgent, ChannelAgents } from './channel-agents';
import { ChannelActivationService } from './channel-activation.service';
import type { ChatbotService } from './chatbot.service';

const session = { tenantId: 't1', installationId: 1001 } as AppSession;

type Raw = Record<string, unknown>;
const rawLine = (id: number, patch: Raw = {}): Raw => ({
  ID: String(id),
  LINE_NAME: `Canal ${id}`,
  ACTIVE: 'Y',
  WELCOME_BOT_ENABLE: 'N',
  WELCOME_BOT_ID: '0',
  ...patch,
});

function setup(
  options: {
    lines?: Raw[];
    agents?: ChannelAgent[];
    /** O `update` não surte efeito no Bitrix (a releitura não confirma). */
    ignoreUpdate?: boolean;
    failWith?: BitrixError;
    failMethod?: string;
  } = {},
) {
  const lines = new Map((options.lines ?? []).map((line) => [Number(line.ID), { ...line }]));
  const agents: ChannelAgent[] = options.agents ?? [
    { id: 'a1', name: 'Vendas', status: 'ACTIVE', botId: 55 },
  ];
  const call = vi.fn(async (_inst: number, method: string, params: Raw) => {
    if (options.failWith && (!options.failMethod || options.failMethod === method)) {
      throw options.failWith;
    }
    if (method === 'imopenlines.config.list.get') return { result: [...lines.values()] };
    if (method === 'imopenlines.config.get') {
      return { result: lines.get(params.CONFIG_ID as number) ?? false };
    }
    if (method === 'imopenlines.config.update') {
      const line = lines.get(params.CONFIG_ID as number);
      if (!line) return { result: false };
      if (!options.ignoreUpdate) {
        const patch = params.PARAMS as Raw;
        Object.assign(line, {
          ...patch,
          WELCOME_BOT_ID: String(patch.WELCOME_BOT_ID ?? line.WELCOME_BOT_ID),
        });
      }
      return { result: true };
    }
    throw new Error(`método inesperado ${method}`);
  });
  const batch = vi.fn(async (_inst: number, commands: Record<string, { params?: Raw }>) => ({
    results: Object.fromEntries(
      Object.entries(commands).map(([key, command]) => [
        key,
        lines.get(command.params!.CONFIG_ID as number),
      ]),
    ),
    errors: {},
  }));
  const syncAgent = vi.fn(async (id: string) => {
    const row = agents.find((a) => a.id === id);
    if (row) row.botId = 55;
    return 'registered' as const;
  });
  const directory = {
    find: async (tenantId: string, id: string) =>
      tenantId === 't1' ? agents.find((a) => a.id === id) : undefined,
    list: async () => agents,
  } as unknown as ChannelAgents;
  const service = new ChannelActivationService(
    { call, batch } as unknown as BitrixClient,
    directory,
    { syncAgent } as unknown as ChatbotService,
  );
  return { service, call, batch, lines, agents, syncAgent };
}

type Setup = ReturnType<typeof setup>;
const updates = (call: Setup['call']) =>
  call.mock.calls.filter(([, method]) => method === 'imopenlines.config.update');
const listCalls = (call: Setup['call']) =>
  call.mock.calls.filter(([, method]) => method === 'imopenlines.config.list.get');
const down = () => new BitrixError('UNAVAILABLE', 'm', 'NETWORK_ERROR', '');

describe('ChannelActivationService.state', () => {
  it('atendendo: lista os canais em que o agente é o bot', async () => {
    const { service } = setup({
      lines: [
        rawLine(1, { LINE_NAME: 'WhatsApp', WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '55' }),
        rawLine(2),
      ],
    });
    expect(await service.state(session, 'a1')).toEqual({
      status: 'attending',
      channels: [{ id: 1, name: 'WhatsApp' }],
    });
  });

  it('sem canal: bot desabilitado ou de outro agente não conta', async () => {
    const { service } = setup({
      lines: [
        rawLine(1, { WELCOME_BOT_ENABLE: 'N', WELCOME_BOT_ID: '55' }),
        rawLine(2, { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '99' }),
      ],
    });
    expect(await service.state(session, 'a1')).toEqual({ status: 'none' });
  });

  it('indisponível quando o Bitrix está fora, sem derrubar a leitura', async () => {
    const { service } = setup({ failWith: down() });
    expect(await service.state(session, 'a1')).toEqual({
      status: 'unavailable',
      reason: 'BITRIX_UNAVAILABLE',
    });
  });

  it('indisponível por falta de permissão aponta o motivo', async () => {
    const { service } = setup({
      failWith: new BitrixError('API_ERROR', 'm', 'insufficient_scope', ''),
    });
    expect(await service.state(session, 'a1')).toMatchObject({ reason: 'NO_PERMISSION' });
  });

  it('agente sem chatbot registrado ainda: BOT_NOT_READY', async () => {
    const { service } = setup({
      agents: [{ id: 'a1', name: 'V', status: 'ACTIVE', botId: null }],
    });
    expect(await service.state(session, 'a1')).toMatchObject({ reason: 'BOT_NOT_READY' });
  });

  it('agente de outro tenant responde 404 sem consultar o Bitrix', async () => {
    const { service, call } = setup();
    await expect(service.state({ ...session, tenantId: 't2' }, 'a1')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(call).not.toHaveBeenCalled();
  });

  it('lê os canais em batch quando o list.get ignora os campos do bot', async () => {
    const { service, call, batch, lines } = setup({
      lines: [rawLine(1, { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '55' })],
    });
    call.mockImplementationOnce(async () => ({
      result: [...lines.values()].map(({ ID, LINE_NAME, ACTIVE }) => ({ ID, LINE_NAME, ACTIVE })),
    }));
    expect(await service.state(session, 'a1')).toMatchObject({ status: 'attending' });
    expect(batch).toHaveBeenCalledTimes(1);
  });

  it('pagina a listagem quando o portal tem mais de 200 canais', async () => {
    const { service, call } = setup();
    const page = Array.from({ length: 200 }, (_, i) => rawLine(i + 1));
    call.mockResolvedValueOnce({ result: page }).mockResolvedValueOnce({
      result: [rawLine(201, { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '55' })],
    });
    expect(await service.state(session, 'a1')).toMatchObject({ status: 'attending' });
    expect(listCalls(call)).toHaveLength(2);
    expect(listCalls(call)[1]![2]).toMatchObject({ PARAMS: { offset: 200 } });
  });

  it('duas leituras seguidas fazem uma chamada ao Bitrix (cache curto)', async () => {
    const { service, call } = setup({ lines: [rawLine(1)] });
    await service.state(session, 'a1');
    await service.state(session, 'a1');
    expect(listCalls(call)).toHaveLength(1);
  });

  it('o cache expira depois do prazo', async () => {
    const { service, call } = setup({ lines: [rawLine(1)] });
    let now = 0;
    service.now = () => now;
    await service.state(session, 'a1');
    now = 31_000;
    await service.state(session, 'a1');
    expect(listCalls(call)).toHaveLength(2);
  });
});

describe('ChannelActivationService.options', () => {
  it('mostra quem atende cada canal hoje', async () => {
    const { service } = setup({
      agents: [
        { id: 'a1', name: 'Vendas', status: 'ACTIVE', botId: 55 },
        { id: 'a2', name: 'Suporte', status: 'ACTIVE', botId: 99 },
      ],
      lines: [
        rawLine(1),
        rawLine(2, { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '55' }),
        rawLine(3, { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '99' }),
        rawLine(4, { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '123', ACTIVE: 'N' }),
      ],
    });
    const { channels } = await service.options(session, 'a1');
    expect(channels.map((c) => c.currentBot)).toEqual([
      { kind: 'none' },
      { kind: 'this' },
      { kind: 'otherAgent', agentId: 'a2', agentName: 'Suporte' },
      { kind: 'external' },
    ]);
    expect(channels[3]!.active).toBe(false);
  });

  it('portal sem canais devolve lista vazia, sem erro', async () => {
    const { service } = setup({ lines: [] });
    expect(await service.options(session, 'a1')).toEqual({ channels: [] });
  });

  it('Bitrix fora vira erro de domínio em linguagem do cliente', async () => {
    const { service } = setup({ failWith: down() });
    await expect(service.options(session, 'a1')).rejects.toMatchObject({
      code: 'CHANNEL_UNAVAILABLE',
    });
  });
});

describe('ChannelActivationService.statusMap', () => {
  it('uma consulta ao Bitrix para todos os agentes', async () => {
    const { service, call } = setup({
      agents: [
        { id: 'a1', name: 'V', status: 'ACTIVE', botId: 55 },
        { id: 'a2', name: 'S', status: 'ACTIVE', botId: 99 },
        { id: 'a3', name: 'N', status: 'ACTIVE', botId: null },
      ],
      lines: [rawLine(1, { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '55' })],
    });
    expect(await service.statusMap(session)).toEqual({ a1: 'attending', a2: 'none', a3: 'none' });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('falha do Bitrix marca todos como indisponíveis em vez de falhar', async () => {
    const { service } = setup({ failWith: down() });
    expect(await service.statusMap(session)).toEqual({ a1: 'unavailable' });
  });
});

describe('ChannelActivationService.attach', () => {
  it('liga num canal sem bot enviando só os campos do bot e confirma relendo', async () => {
    const { service, call } = setup({ lines: [rawLine(1)] });
    const state = await service.attach(session, 'a1', 1, false);
    expect(updates(call)).toEqual([
      [
        1001,
        'imopenlines.config.update',
        {
          CONFIG_ID: 1,
          PARAMS: {
            WELCOME_BOT_ENABLE: 'Y',
            WELCOME_BOT_ID: 55,
            WELCOME_BOT_JOIN: 'always',
            WELCOME_BOT_LEFT: 'queue',
          },
        },
      ],
    ]);
    expect(state).toEqual({ status: 'attending', channels: [{ id: 1, name: 'Canal 1' }] });
  });

  it('canal com outro bot: 409 com quem atende, sem alterar nada', async () => {
    const { service, call } = setup({
      agents: [
        { id: 'a1', name: 'Vendas', status: 'ACTIVE', botId: 55 },
        { id: 'a2', name: 'Suporte', status: 'ACTIVE', botId: 99 },
      ],
      lines: [rawLine(1, { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '99' })],
    });
    const error = await service.attach(session, 'a1', 1, false).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DomainError);
    expect(error).toMatchObject({
      code: 'CHANNEL_HAS_OTHER_BOT',
      details: {
        channelName: 'Canal 1',
        currentBot: { kind: 'otherAgent', agentName: 'Suporte' },
      },
    });
    expect((error as DomainError).getStatus()).toBe(409);
    expect(updates(call)).toHaveLength(0);
  });

  it('com replace substitui o bot de fora do app', async () => {
    const { service, lines } = setup({
      lines: [rawLine(1, { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '123' })],
    });
    await service.attach(session, 'a1', 1, true);
    expect(lines.get(1)).toMatchObject({ WELCOME_BOT_ID: '55', WELCOME_BOT_ENABLE: 'Y' });
  });

  it('já ligado a este agente não altera o canal', async () => {
    const { service, call } = setup({
      lines: [rawLine(1, { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '55' })],
    });
    await service.attach(session, 'a1', 1, false);
    expect(updates(call)).toHaveLength(0);
  });

  it('agente inativo não é ligado', async () => {
    const { service, call } = setup({
      agents: [{ id: 'a1', name: 'V', status: 'INACTIVE', botId: 55 }],
      lines: [rawLine(1)],
    });
    await expect(service.attach(session, 'a1', 1, false)).rejects.toMatchObject({
      code: 'CHANNEL_AGENT_INACTIVE',
    });
    expect(call).not.toHaveBeenCalled();
  });

  it('sem chatbot registrado, registra antes de ligar', async () => {
    const { service, syncAgent } = setup({
      agents: [{ id: 'a1', name: 'V', status: 'ACTIVE', botId: null }],
      lines: [rawLine(1)],
    });
    await service.attach(session, 'a1', 1, false);
    expect(syncAgent).toHaveBeenCalledWith('a1');
  });

  it('chatbot que não registra vira CHANNEL_BOT_NOT_READY', async () => {
    const { service, syncAgent } = setup({
      agents: [{ id: 'a1', name: 'V', status: 'ACTIVE', botId: null }],
      lines: [rawLine(1)],
    });
    syncAgent.mockRejectedValue(new Error('bitrix fora'));
    await expect(service.attach(session, 'a1', 1, false)).rejects.toMatchObject({
      code: 'CHANNEL_BOT_NOT_READY',
    });
  });

  it('a releitura que não confirma vira CHANNEL_NOT_CONFIRMED, não sucesso', async () => {
    const { service } = setup({ lines: [rawLine(1)], ignoreUpdate: true });
    await expect(service.attach(session, 'a1', 1, false)).rejects.toMatchObject({
      code: 'CHANNEL_NOT_CONFIRMED',
      details: { manualPath: expect.any(String) },
    });
  });

  it('canal inexistente responde 404', async () => {
    const { service } = setup({ lines: [] });
    await expect(service.attach(session, 'a1', 9, false)).rejects.toMatchObject({
      code: 'CHANNEL_NOT_FOUND',
    });
  });

  it('sem permissão no Bitrix: CHANNEL_NO_PERMISSION em linguagem do cliente', async () => {
    const { service } = setup({
      lines: [rawLine(1)],
      failWith: new BitrixError(
        'API_ERROR',
        'imopenlines.config.update',
        'CONFIG_WRONG_USER_PERMISSION',
        'x',
      ),
      failMethod: 'imopenlines.config.update',
    });
    const error = (await service
      .attach(session, 'a1', 1, false)
      .catch((e: unknown) => e)) as DomainError;
    expect(error.code).toBe('CHANNEL_NO_PERMISSION');
    expect(error.message).not.toMatch(/CONFIG_WRONG/);
  });

  it('ligar invalida o cache da lista', async () => {
    const { service, call } = setup({ lines: [rawLine(1)] });
    await service.state(session, 'a1');
    await service.attach(session, 'a1', 1, false);
    expect(listCalls(call)).toHaveLength(2);
  });

  it('agente de outro tenant responde 404 sem tocar no Bitrix', async () => {
    const { service, call } = setup({ lines: [rawLine(1)] });
    await expect(
      service.attach({ ...session, tenantId: 't2' }, 'a1', 1, false),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(call).not.toHaveBeenCalled();
  });
});

describe('ChannelActivationService.detach', () => {
  it('desabilita só o bot do canal em que o agente atende', async () => {
    const { service, call } = setup({
      lines: [rawLine(1, { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '55' })],
    });
    const state = await service.detach(session, 'a1', 1);
    expect(updates(call)).toEqual([
      [1001, 'imopenlines.config.update', { CONFIG_ID: 1, PARAMS: { WELCOME_BOT_ENABLE: 'N' } }],
    ]);
    expect(state).toEqual({ status: 'none' });
  });

  it('não mexe em canal em que o agente não é o bot', async () => {
    const { service, call } = setup({
      lines: [rawLine(1, { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '99' })],
    });
    await expect(service.detach(session, 'a1', 1)).rejects.toMatchObject({
      code: 'CHANNEL_NOT_ATTACHED',
    });
    expect(updates(call)).toHaveLength(0);
  });

  it('releitura que ainda mostra o agente vira CHANNEL_NOT_CONFIRMED', async () => {
    const { service } = setup({
      lines: [rawLine(1, { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: '55' })],
      ignoreUpdate: true,
    });
    await expect(service.detach(session, 'a1', 1)).rejects.toMatchObject({
      code: 'CHANNEL_NOT_CONFIRMED',
    });
  });
});
