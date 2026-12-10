import { describe, expect, it, vi } from 'vitest';
import type { McpToolSnapshot } from '../../shared/database/schema/index';
import type { McpConnectionRow } from './agent-mcp.repository';
import { LocalMcpConnections } from './local-mcp-connections';
import { McpClientError } from './mcp-client.service';

const TENANT = 't1';
const AGENT = 'a1';

const input = {
  name: 'ERP',
  description: 'Consulta pedidos',
  url: 'https://mcp.exemplo.com/mcp',
  urlType: 'STREAMABLEHTTP' as const,
  authType: 'HEADERS' as const,
  headers: [{ name: 'Authorization', value: 'Bearer segredo-123' }],
};

const raw = (name: string) => ({
  name,
  description: `faz ${name}`,
  inputSchema: { type: 'object' },
});

function setup(listed: ReturnType<typeof raw>[] = [raw('consultar'), raw('criar')]) {
  const rows = new Map<string, McpConnectionRow>();
  let seq = 0;
  const connections = {
    list: vi.fn(async (t: string, a: string) =>
      [...rows.values()].filter((r) => r.tenantId === t && r.agentId === a),
    ),
    find: vi.fn(async (t: string, a: string, id: string) => {
      const row = rows.get(id);
      return row && row.tenantId === t && row.agentId === a ? row : undefined;
    }),
    insert: vi.fn(async (tenantId: string, agentId: string, v: Partial<McpConnectionRow>) => {
      const row = {
        id: `c${++seq}`,
        tenantId,
        agentId,
        createdAt: new Date('2026-12-09T10:00:00Z'),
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
  };
  const state = { listed };
  const client = { listTools: vi.fn(async () => state.listed) };
  const oauth = {
    start: vi.fn(async () => 'https://auth.exemplo.com/authorize?x=1'),
    drop: vi.fn(async () => undefined),
    revoke: vi.fn(async () => undefined),
  };
  const local = new LocalMcpConnections(connections as never, client as never, oauth as never);
  return { local, rows, connections, client, state, oauth };
}

describe('LocalMcpConnections.create', () => {
  it('conecta, guarda o snapshot com tudo inativo e cifra o cabeçalho', async () => {
    const { local, rows, client } = setup();

    const view = await local.create(TENANT, AGENT, input);

    expect(client.listTools).toHaveBeenCalledWith(
      expect.objectContaining({ url: input.url, headers: { Authorization: 'Bearer segredo-123' } }),
    );
    const row = [...rows.values()][0]!;
    expect(row).toMatchObject({
      status: 'CONNECTED',
      gptmakerMcpId: null,
      disabledTools: ['consultar', 'criar'],
    });
    expect(row.toolsSnapshot.map((t) => t.name)).toEqual(['consultar', 'criar']);
    expect(view).toMatchObject({ status: 'connected', headerNames: ['Authorization'] });
    expect(JSON.stringify(view)).not.toContain('segredo-123');
  });

  it.each([
    ['BLOCKED', 422, 'não é permitido'],
    ['UNAUTHORIZED', 422, 'recusou a autenticação'],
    ['PROTOCOL', 422, 'não respondeu como um servidor MCP'],
    ['TIMEOUT', 503, 'demorou demais'],
    ['UNREACHABLE', 503, 'Não foi possível conectar'],
  ] as const)(
    '%s: nada é salvo e a mensagem não vaza URL nem segredo',
    async (kind, status, text) => {
      const { local, rows, client } = setup();
      client.listTools.mockRejectedValue(new McpClientError(kind, 'tools'));

      const error = await local.create(TENANT, AGENT, input).catch((e: unknown) => e);

      expect(rows.size).toBe(0);
      expect(error).toMatchObject({ status });
      const message = (error as Error).message;
      expect(message).toContain(text);
      expect(message).not.toContain('segredo-123');
      expect(message).not.toContain('mcp.exemplo.com');
    },
  );

  it('exige o valor do cabeçalho na criação', async () => {
    const { local, client } = setup();

    await expect(
      local.create(TENANT, AGENT, { ...input, headers: [{ name: 'Authorization' }] }),
    ).rejects.toMatchObject({ code: 'MCP_HEADER_VALUE_REQUIRED' });
    expect(client.listTools).not.toHaveBeenCalled();
  });

  it('OAuth: nasce aguardando autorização, devolve o endereço do provedor e não lê ferramentas', async () => {
    const { local, rows, client, oauth } = setup();

    const view = await local.create(TENANT, AGENT, { ...input, authType: 'OAUTH', headers: [] });

    expect(view).toMatchObject({
      status: 'pending_auth',
      authType: 'OAUTH',
      authorizationUrl: 'https://auth.exemplo.com/authorize?x=1',
    });
    expect(oauth.start).toHaveBeenCalledOnce();
    expect(client.listTools).not.toHaveBeenCalled();
    expect(rows.size).toBe(1);
  });

  it('OAuth: se o servidor não oferece OAuth, nada fica salvo', async () => {
    const { local, rows, oauth } = setup();
    oauth.start.mockRejectedValue(new Error('sem oauth'));

    await expect(
      local.create(TENANT, AGENT, { ...input, authType: 'OAUTH', headers: [] }),
    ).rejects.toThrow('sem oauth');
    expect(rows.size).toBe(0);
  });
});

describe('LocalMcpConnections.update', () => {
  it('sem novo valor mantém o cabeçalho e a escolha das ferramentas', async () => {
    const { local, rows, client, state } = setup();
    const created = await local.create(TENANT, AGENT, input);
    await local.setToolActive(TENANT, AGENT, created.id, 'consultar', true);
    state.listed = [raw('consultar'), raw('criar'), raw('nova')];

    await local.update(TENANT, AGENT, created.id, {
      ...input,
      name: 'ERP novo',
      headers: [{ name: 'authorization' }],
    });

    expect(client.listTools).toHaveBeenLastCalledWith(
      expect.objectContaining({ headers: { authorization: 'Bearer segredo-123' } }),
    );
    const row = rows.get(created.id)!;
    expect(row.name).toBe('ERP novo');
    // `consultar` continua ativa; `criar` continua inativa; `nova` entra inativa.
    expect(row.disabledTools.sort()).toEqual(['criar', 'nova']);
  });

  it('falha ao conectar mantém a conexão anterior', async () => {
    const { local, rows, client } = setup();
    const created = await local.create(TENANT, AGENT, input);
    client.listTools.mockRejectedValue(new McpClientError('UNREACHABLE', 'tools'));

    await expect(
      local.update(TENANT, AGENT, created.id, { ...input, name: 'Outro' }),
    ).rejects.toMatchObject({ code: 'MCP_CONNECTION_FAILED' });
    expect(rows.get(created.id)!.name).toBe('ERP');
  });

  it('conexão de outro agente ou tenant não existe', async () => {
    const { local } = setup();
    const created = await local.create(TENANT, AGENT, input);

    await expect(local.update('outro', AGENT, created.id, input)).rejects.toMatchObject({
      status: 404,
    });
    await expect(local.update(TENANT, 'outro', created.id, input)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe('LocalMcpConnections: ferramentas', () => {
  it('lista pelo nome, ativa e desativa', async () => {
    const { local } = setup();
    const { id } = await local.create(TENANT, AGENT, input);

    expect(await local.tools(TENANT, AGENT, id)).toEqual([
      expect.objectContaining({ id: 'consultar', name: 'consultar', active: false, notice: null }),
      expect.objectContaining({ id: 'criar', active: false }),
    ]);
    expect(await local.setToolActive(TENANT, AGENT, id, 'consultar', true)).toMatchObject({
      active: true,
    });
    expect((await local.tools(TENANT, AGENT, id))[0]!.active).toBe(true);
    await local.setToolActive(TENANT, AGENT, id, 'consultar', false);
    expect((await local.tools(TENANT, AGENT, id))[0]!.active).toBe(false);
  });

  it('ferramenta inexistente responde 404', async () => {
    const { local } = setup();
    const { id } = await local.create(TENANT, AGENT, input);

    await expect(local.setToolActive(TENANT, AGENT, id, 'nao-existe', true)).rejects.toMatchObject({
      code: 'MCP_TOOL_NOT_FOUND',
    });
  });

  it('esquema grande demais não pode ser ativado', async () => {
    const { local, rows } = setup();
    const { id } = await local.create(TENANT, AGENT, input);
    const row = rows.get(id)!;
    row.toolsSnapshot = row.toolsSnapshot.map((t): McpToolSnapshot => ({
      ...t,
      notice: 'schema_too_large',
    }));

    await expect(local.setToolActive(TENANT, AGENT, id, 'consultar', true)).rejects.toMatchObject({
      code: 'MCP_TOOL_TOO_LARGE',
    });
    expect((await local.tools(TENANT, AGENT, id))[0]).toMatchObject({
      active: false,
      notice: 'schema_too_large',
    });
  });

  it('o agente tem no máximo 100 ferramentas ativas', async () => {
    const many = Array.from({ length: 50 }, (_, i) => raw(`t${i}`));
    const { local, rows, state } = setup(many);
    const a = await local.create(TENANT, AGENT, input);
    const b = await local.create(TENANT, AGENT, { ...input, name: 'Outra' });
    state.listed = [...many, raw('extra')];
    for (const id of [a.id, b.id]) rows.get(id)!.disabledTools = [];
    // 100 ativas (50 + 50). A 101ª, em qualquer conexão, é recusada.
    rows.get(a.id)!.toolsSnapshot.push({
      name: 'extra',
      description: null,
      inputSchema: {},
      notice: null,
    });
    rows.get(a.id)!.disabledTools = ['extra'];

    await expect(local.setToolActive(TENANT, AGENT, a.id, 'extra', true)).rejects.toMatchObject({
      code: 'MCP_TOOL_LIMIT',
    });
  });

  it('sincronizar mantém a escolha, deixa a nova inativa e volta a conectada', async () => {
    const { local, rows, state } = setup();
    const { id } = await local.create(TENANT, AGENT, input);
    await local.setToolActive(TENANT, AGENT, id, 'consultar', true);
    rows.get(id)!.status = 'ERROR';
    state.listed = [raw('consultar'), raw('nova')];

    const tools = await local.sync(TENANT, AGENT, id);

    expect(tools.map((t) => [t.name, t.active])).toEqual([
      ['consultar', true],
      ['nova', false],
    ]);
    expect(rows.get(id)).toMatchObject({ status: 'CONNECTED', lastError: null });
  });

  it('falha ao sincronizar marca erro com o motivo e propaga', async () => {
    const { local, rows, client } = setup();
    const { id } = await local.create(TENANT, AGENT, input);
    client.listTools.mockRejectedValue(new McpClientError('TIMEOUT', 'tools'));

    await expect(local.sync(TENANT, AGENT, id)).rejects.toMatchObject({ status: 503 });
    expect(rows.get(id)).toMatchObject({ status: 'ERROR' });
    expect(rows.get(id)!.lastError).toContain('demorou demais');
  });

  it('servidor com mais de 50 ferramentas avisa o corte', async () => {
    const { local } = setup(Array.from({ length: 55 }, (_, i) => raw(`t${i}`)));

    const view = await local.create(TENANT, AGENT, input);

    expect(view.toolsTruncated).toBe(true);
    expect(await local.tools(TENANT, AGENT, view.id)).toHaveLength(50);
  });
});

describe('LocalMcpConnections.remove', () => {
  it('apaga a conexão; outra inexistente responde 404', async () => {
    const { local, rows, connections } = setup();
    const { id } = await local.create(TENANT, AGENT, input);

    await local.remove(TENANT, AGENT, id);

    expect(rows.size).toBe(0);
    expect(connections.delete).toHaveBeenCalledWith(TENANT, AGENT, id);
    await expect(local.remove(TENANT, AGENT, id)).rejects.toMatchObject({ status: 404 });
  });
});
