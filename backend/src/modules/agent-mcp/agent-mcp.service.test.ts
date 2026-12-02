import { describe, expect, it, vi } from 'vitest';
import { GptMakerError } from '../gptmaker/gptmaker.errors';
import type { McpConnectionRow } from './agent-mcp.repository';
import { AgentMcpService } from './agent-mcp.service';

const TENANT = 't1';
const AGENT = '11111111-1111-4111-8111-111111111111';

const input = {
  name: 'ERP',
  description: 'Consulta pedidos',
  url: 'https://mcp.exemplo.com/mcp',
  urlType: 'STREAMABLEHTTP',
  authType: 'HEADERS',
  headers: [{ name: 'Authorization', value: 'Bearer segredo-123' }],
};

type Tool = { id: string; name: string; active: boolean };

function setup(opts: { tools?: Tool[] } = {}) {
  const rows = new Map<string, McpConnectionRow>();
  let seq = 0;
  const connections = {
    list: vi.fn(async () => [...rows.values()]),
    find: vi.fn(async (_t: string, _a: string, id: string) => rows.get(id)),
    insert: vi.fn(async (tenantId: string, agentId: string, v: Partial<McpConnectionRow>) => {
      const row = {
        id: `c${++seq}`,
        tenantId,
        agentId,
        createdAt: new Date('2026-11-12T10:00:00Z'),
        updatedAt: new Date(),
        ...v,
      } as McpConnectionRow;
      rows.set(row.id, row);
      return row;
    }),
    update: vi.fn(async (_t: string, _a: string, id: string, patch: Partial<McpConnectionRow>) => {
      const row = rows.get(id);
      if (!row) return undefined;
      const next = { ...row, ...patch };
      rows.set(id, next);
      return next;
    }),
    delete: vi.fn(async (_t: string, _a: string, id: string) => void rows.delete(id)),
    deleteByAgent: vi.fn(async () => {
      rows.clear();
    }),
  };
  const remoteTools = opts.tools ?? [{ id: 'x1', name: 'consultar', active: false }];
  let mcpSeq = 0;
  const gptmaker = {
    addMcp: vi.fn(async () => `mcp-${++mcpSeq}`),
    listMcpTools: vi.fn(async () => remoteTools.map((t) => ({ ...t }))),
    activateMcpTool: vi.fn(async () => {}),
    deactivateMcpTool: vi.fn(async () => {}),
    syncMcpTools: vi.fn(async () => {}),
    deleteMcp: vi.fn(async () => {}),
  };
  const agents = {
    getById: vi.fn(async (tenantId: string, id: string) => {
      if (tenantId !== TENANT || id !== AGENT) throw new Error('AGENT_NOT_FOUND');
      return { id, gptmakerAgentId: 'gm-1' };
    }),
  };
  const events = { register: vi.fn() };
  const service = new AgentMcpService(
    agents as never,
    connections as never,
    gptmaker as never,
    events as never,
    { NODE_ENV: 'production' } as never,
  );
  return { service, rows, connections, gptmaker, agents, remoteTools };
}

const gmError = (kind: ConstructorParameters<typeof GptMakerError>[0]) =>
  new GptMakerError(kind, 'mcp.add', 'Bearer segredo-123 https://mcp.exemplo.com', {
    body: { echo: 'Bearer segredo-123' },
  });

describe('AgentMcpService.create', () => {
  it('conecta, ativa as ferramentas e guarda cabeçalho; a view não traz o valor', async () => {
    const { service, rows, gptmaker } = setup();
    const view = await service.create(TENANT, AGENT, input);

    expect(view).toMatchObject({ status: 'connected', headerNames: ['Authorization'] });
    expect(JSON.stringify(view)).not.toContain('segredo-123');
    expect(gptmaker.addMcp).toHaveBeenCalledWith(
      'gm-1',
      expect.objectContaining({ headers: { Authorization: 'Bearer segredo-123' } }),
    );
    expect(gptmaker.activateMcpTool).toHaveBeenCalledWith('mcp-1', 'x1');
    expect([...rows.values()][0]?.gptmakerMcpId).toBe('mcp-1');
  });

  it.each([
    ['http em produção', { url: 'http://mcp.exemplo.com/mcp' }],
    ['host local', { url: 'https://localhost/mcp' }],
    ['IP privado', { url: 'https://10.0.0.5/mcp' }],
    ['OAuth', { authType: 'OAUTH', headers: [] }],
  ])('recusa %s sem chamar o GPTMaker', async (_nome, patch) => {
    const { service, gptmaker, connections } = setup();
    await expect(service.create(TENANT, AGENT, { ...input, ...patch })).rejects.toBeDefined();
    expect(gptmaker.addMcp).not.toHaveBeenCalled();
    expect(connections.insert).not.toHaveBeenCalled();
  });

  it('exige o valor do cabeçalho na criação', async () => {
    const { service } = setup();
    await expect(
      service.create(TENANT, AGENT, { ...input, headers: [{ name: 'Authorization' }] }),
    ).rejects.toMatchObject({ code: 'MCP_HEADER_VALUE_REQUIRED' });
  });

  it('GPTMaker recusa: nada fica salvo e o erro não carrega segredos', async () => {
    const { service, rows, gptmaker } = setup();
    gptmaker.addMcp.mockRejectedValueOnce(gmError('VALIDATION'));

    const error = await service.create(TENANT, AGENT, input).catch((e: unknown) => e);

    expect(rows.size).toBe(0);
    expect(error).toMatchObject({ code: 'MCP_CONNECTION_FAILED' });
    expect(
      JSON.stringify([(error as Error).message, (error as { details?: unknown }).details]),
    ).not.toMatch(/segredo-123|mcp\.exemplo/);
  });

  it('falha depois do add: remove a conexão órfã do GPTMaker e do banco', async () => {
    const { service, rows, gptmaker } = setup();
    gptmaker.listMcpTools.mockRejectedValueOnce(gmError('UNAVAILABLE'));

    await expect(service.create(TENANT, AGENT, input)).rejects.toMatchObject({
      code: 'MCP_CONNECTION_FAILED',
    });
    expect(gptmaker.deleteMcp).toHaveBeenCalledWith('mcp-1');
    expect(rows.size).toBe(0);
  });

  it('agente de outro tenant não é encontrado', async () => {
    const { service } = setup();
    await expect(service.create('outro', AGENT, input)).rejects.toThrow('AGENT_NOT_FOUND');
  });
});

describe('AgentMcpService isolamento', () => {
  it.each([
    ['listar', (s: AgentMcpService, t: string) => s.list(t, AGENT)],
    ['editar', (s: AgentMcpService, t: string) => s.update(t, AGENT, 'c1', input)],
    ['remover', (s: AgentMcpService, t: string) => s.remove(t, AGENT, 'c1')],
    ['ferramentas', (s: AgentMcpService, t: string) => s.tools(t, AGENT, 'c1')],
    [
      'ativar ferramenta',
      (s: AgentMcpService, t: string) => s.setToolActive(t, AGENT, 'c1', 'x1', true),
    ],
    ['sincronizar', (s: AgentMcpService, t: string) => s.sync(t, AGENT, 'c1')],
  ])('outro tenant não consegue %s e nada chega ao GPTMaker', async (_nome, run) => {
    const { service, gptmaker } = setup();
    await service.create(TENANT, AGENT, input);
    gptmaker.addMcp.mockClear();
    await expect(run(service, 'outro')).rejects.toThrow('AGENT_NOT_FOUND');
    expect(gptmaker.addMcp).not.toHaveBeenCalled();
    expect(gptmaker.deleteMcp).not.toHaveBeenCalled();
    expect(gptmaker.deactivateMcpTool).not.toHaveBeenCalled();
  });

  it('conexão que não é do agente da URL responde 404', async () => {
    const { service, connections } = setup();
    await service.create(TENANT, AGENT, input);
    connections.find.mockResolvedValueOnce(undefined);
    await expect(service.remove(TENANT, AGENT, 'c1')).rejects.toMatchObject({
      code: 'MCP_CONNECTION_NOT_FOUND',
    });
  });
});

describe('AgentMcpService.update', () => {
  it('cria a nova, remove a antiga, mantém o cabeçalho e as ferramentas desativadas', async () => {
    const { service, rows, gptmaker } = setup();
    const created = await service.create(TENANT, AGENT, input);
    await service.setToolActive(TENANT, AGENT, created.id, 'x1', false);
    gptmaker.activateMcpTool.mockClear();
    gptmaker.deactivateMcpTool.mockClear();

    const view = await service.update(TENANT, AGENT, created.id, {
      ...input,
      name: 'ERP novo',
      url: 'https://outro.exemplo.com/mcp',
      headers: [{ name: 'authorization' }],
    });

    expect(view).toMatchObject({ name: 'ERP novo', url: 'https://outro.exemplo.com/mcp' });
    expect(gptmaker.addMcp).toHaveBeenLastCalledWith(
      'gm-1',
      expect.objectContaining({ headers: { authorization: 'Bearer segredo-123' } }),
    );
    expect(gptmaker.deleteMcp).toHaveBeenCalledWith('mcp-1');
    expect(rows.get(created.id)?.gptmakerMcpId).toBe('mcp-2');
    // A ferramenta continua desativada na conexão nova (ela já nasce inativa no mock).
    expect(gptmaker.activateMcpTool).not.toHaveBeenCalled();
  });

  it('banco falha ao trocar: remove a nova do GPTMaker e mantém a antiga', async () => {
    const { service, rows, gptmaker, connections } = setup();
    const created = await service.create(TENANT, AGENT, input);
    connections.update.mockRejectedValueOnce(new Error('db fora'));

    await expect(
      service.update(TENANT, AGENT, created.id, { ...input, name: 'Novo' }),
    ).rejects.toMatchObject({ code: 'MCP_CONNECTION_FAILED' });

    expect(gptmaker.deleteMcp).toHaveBeenCalledWith('mcp-2');
    expect(gptmaker.deleteMcp).not.toHaveBeenCalledWith('mcp-1');
    expect(rows.get(created.id)).toMatchObject({ name: 'ERP', gptmakerMcpId: 'mcp-1' });
  });

  it('falha ao recriar: a antiga continua ativa e inalterada', async () => {
    const { service, rows, gptmaker } = setup();
    const created = await service.create(TENANT, AGENT, input);
    gptmaker.addMcp.mockRejectedValueOnce(gmError('VALIDATION'));

    await expect(
      service.update(TENANT, AGENT, created.id, { ...input, name: 'Novo' }),
    ).rejects.toMatchObject({ code: 'MCP_CONNECTION_FAILED' });

    expect(gptmaker.deleteMcp).not.toHaveBeenCalled();
    expect(rows.get(created.id)).toMatchObject({
      name: 'ERP',
      gptmakerMcpId: 'mcp-1',
      status: 'CONNECTED',
    });
  });

  it('conexão inexistente responde 404', async () => {
    const { service } = setup();
    await expect(service.update(TENANT, AGENT, 'nao-existe', input)).rejects.toMatchObject({
      code: 'MCP_CONNECTION_NOT_FOUND',
    });
  });
});

describe('AgentMcpService.remove', () => {
  it('remove no GPTMaker e do banco', async () => {
    const { service, rows, gptmaker } = setup();
    const created = await service.create(TENANT, AGENT, input);
    await service.remove(TENANT, AGENT, created.id);
    expect(gptmaker.deleteMcp).toHaveBeenCalledWith('mcp-1');
    expect(rows.size).toBe(0);
  });

  it('já removida no GPTMaker: conclui localmente', async () => {
    const { service, rows, gptmaker } = setup();
    const created = await service.create(TENANT, AGENT, input);
    gptmaker.deleteMcp.mockRejectedValueOnce(gmError('NOT_FOUND'));
    await service.remove(TENANT, AGENT, created.id);
    expect(rows.size).toBe(0);
  });

  it('erro do GPTMaker mantém o registro', async () => {
    const { service, rows, gptmaker } = setup();
    const created = await service.create(TENANT, AGENT, input);
    gptmaker.deleteMcp.mockRejectedValueOnce(gmError('UNAVAILABLE'));
    await expect(service.remove(TENANT, AGENT, created.id)).rejects.toBeDefined();
    expect(rows.size).toBe(1);
  });

  it('agente removido apaga os registros das conexões', async () => {
    const { service, rows } = setup();
    await service.create(TENANT, AGENT, input);
    await service.onAgentChanged({ agentId: AGENT, tenantId: TENANT, kind: 'removed' });
    expect(rows.size).toBe(0);
  });
});

describe('AgentMcpService ferramentas', () => {
  it('desativa uma ferramenta e a lista a mostra inativa', async () => {
    const { service, gptmaker, rows } = setup();
    const created = await service.create(TENANT, AGENT, input);
    const tool = await service.setToolActive(TENANT, AGENT, created.id, 'x1', false);
    expect(tool.active).toBe(false);
    expect(gptmaker.deactivateMcpTool).toHaveBeenCalledWith('mcp-1', 'x1');
    expect(rows.get(created.id)?.disabledTools).toEqual(['consultar']);
  });

  it('ferramenta inexistente responde 404', async () => {
    const { service } = setup();
    const created = await service.create(TENANT, AGENT, input);
    await expect(
      service.setToolActive(TENANT, AGENT, created.id, 'zzz', true),
    ).rejects.toMatchObject({ code: 'MCP_TOOL_NOT_FOUND' });
  });

  it('sincronização com ferramenta nova a deixa inativa', async () => {
    const { service, gptmaker, remoteTools } = setup();
    const created = await service.create(TENANT, AGENT, input);
    // O servidor ganha a ferramenta; o GPTMaker só a enxerga depois de `sync-tools`.
    gptmaker.syncMcpTools.mockImplementationOnce(async () => {
      remoteTools.push({ id: 'x2', name: 'cancelar_pedido', active: true });
    });

    const tools = await service.sync(TENANT, AGENT, created.id);

    expect(gptmaker.syncMcpTools).toHaveBeenCalledWith('mcp-1');
    expect(gptmaker.deactivateMcpTool).toHaveBeenCalledWith('mcp-1', 'x2');
    expect(tools.map((t) => t.name)).toContain('cancelar_pedido');
  });

  it('conexão que sumiu no GPTMaker vira erro para o usuário remover ou recriar', async () => {
    const { service, rows, gptmaker } = setup();
    const created = await service.create(TENANT, AGENT, input);
    gptmaker.listMcpTools.mockRejectedValueOnce(gmError('NOT_FOUND'));

    await expect(service.tools(TENANT, AGENT, created.id)).rejects.toMatchObject({
      code: 'MCP_CONNECTION_FAILED',
    });
    expect(rows.get(created.id)).toMatchObject({ status: 'ERROR' });
    expect(rows.get(created.id)?.lastError).toContain('não foi encontrada');
    expect(rows.get(created.id)?.lastError).not.toContain('GPTMaker');
  });
});
