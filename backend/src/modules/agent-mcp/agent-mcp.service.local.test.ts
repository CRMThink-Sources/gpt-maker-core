import { describe, expect, it, vi } from 'vitest';
import { AgentMcpService } from './agent-mcp.service';

const TENANT = 't1';
const input = {
  name: 'ERP',
  description: 'Consulta pedidos',
  url: 'https://mcp.exemplo.com/mcp',
  urlType: 'STREAMABLEHTTP',
  authType: 'HEADERS',
  headers: [{ name: 'Authorization', value: 'Bearer x' }],
};

/** Despacho por agente: com espelho no GPTMaker segue o caminho dele; sem espelho, o local. */
function setup(gptmakerAgentId: string | null, provider: string | null = null) {
  const local = {
    create: vi.fn(async () => ({ id: 'l1' })),
    update: vi.fn(async () => ({ id: 'l1' })),
    remove: vi.fn(async () => undefined),
    tools: vi.fn(async () => []),
    setToolActive: vi.fn(async () => ({ id: 't' })),
    sync: vi.fn(async () => []),
  };
  const gptmaker = { addMcp: vi.fn(), listMcpTools: vi.fn(), deleteMcp: vi.fn() };
  const agents = {
    getById: vi.fn(async (_t: string, id: string) => ({
      id,
      gptmakerAgentId,
      modelId: provider ? 'm1' : null,
    })),
  };
  const connections = { insert: vi.fn(), find: vi.fn(), list: vi.fn(async () => []) };
  const service = new AgentMcpService(
    agents as never,
    connections as never,
    gptmaker as never,
    { register: vi.fn() } as never,
    { NODE_ENV: 'production' } as never,
    local as never,
    {
      select: () => ({ from: () => ({ where: async () => (provider ? [{ provider }] : []) }) }),
    } as never,
  );
  return { service, local, gptmaker, connections };
}

describe('AgentMcpService: agente de motor interno', () => {
  it('cria, edita, remove, lista ferramentas, ativa e sincroniza pelo ramo local', async () => {
    const { service, local, gptmaker } = setup(null);

    await service.create(TENANT, 'a1', input);
    await service.update(TENANT, 'a1', 'c1', input);
    await service.remove(TENANT, 'a1', 'c1');
    await service.tools(TENANT, 'a1', 'c1');
    await service.setToolActive(TENANT, 'a1', 'c1', 'eco', true);
    await service.sync(TENANT, 'a1', 'c1');

    expect(local.create).toHaveBeenCalledOnce();
    expect(local.update).toHaveBeenCalledWith(TENANT, 'a1', 'c1', expect.anything(), undefined);
    expect(local.remove).toHaveBeenCalledOnce();
    expect(local.tools).toHaveBeenCalledOnce();
    expect(local.setToolActive).toHaveBeenCalledWith(TENANT, 'a1', 'c1', 'eco', true);
    expect(local.sync).toHaveBeenCalledOnce();
    expect(gptmaker.addMcp).not.toHaveBeenCalled();
    expect(gptmaker.deleteMcp).not.toHaveBeenCalled();
  });

  it('valida a entrada antes (URL interna é recusada sem conectar)', async () => {
    const { service, local } = setup(null);

    await expect(
      service.create(TENANT, 'a1', { ...input, url: 'https://10.0.0.5/mcp' }),
    ).rejects.toBeDefined();
    expect(local.create).not.toHaveBeenCalled();
  });

  it('aceita OAuth no agente interno', async () => {
    const { service, local } = setup(null);

    await service.create(TENANT, 'a1', { ...input, authType: 'OAUTH', headers: [] });

    expect(local.create).toHaveBeenCalledWith(
      TENANT,
      'a1',
      expect.objectContaining({ authType: 'OAUTH' }),
      undefined,
    );
  });
});

describe('AgentMcpService: agente com espelho no GPTMaker', () => {
  it('não usa o ramo local e recusa OAuth com a mensagem de não suportado', async () => {
    const { service, local, gptmaker } = setup('gm-1');

    await expect(
      service.create(TENANT, 'a1', { ...input, authType: 'OAUTH', headers: [] }),
    ).rejects.toMatchObject({ code: 'MCP_OAUTH_UNSUPPORTED', status: 422 });
    expect(gptmaker.addMcp).not.toHaveBeenCalled();
    expect(local.create).not.toHaveBeenCalled();
  });
});

describe('AgentMcpService: agente que trocou para o motor interno e mantém o espelho', () => {
  it('modelo openrouter com gptmakerAgentId preenchido usa o ramo local e aceita OAuth', async () => {
    const { service, local, gptmaker } = setup('gm-1', 'openrouter');

    await service.create(TENANT, 'a1', { ...input, authType: 'OAUTH', headers: [] });

    expect(local.create).toHaveBeenCalledOnce();
    expect(gptmaker.addMcp).not.toHaveBeenCalled();
  });

  it('modelo do GPTMaker com espelho segue o caminho do GPTMaker', async () => {
    const { service, local } = setup('gm-1', 'openai');

    await expect(
      service.create(TENANT, 'a1', { ...input, authType: 'OAUTH', headers: [] }),
    ).rejects.toMatchObject({ code: 'MCP_OAUTH_UNSUPPORTED' });
    expect(local.create).not.toHaveBeenCalled();
  });
});
