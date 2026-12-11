import { describe, expect, it, vi } from 'vitest';
import type { McpToolSnapshot } from '../../shared/database/schema/index';
import type { McpConnectionRow } from './agent-mcp.repository';
import { McpClientError } from './mcp-client.service';
import { McpRuntimeService } from './mcp-runtime.service';

const TENANT = 't1';
const AGENT = 'a1';
const SECRET = 'Bearer segredo-123';

const snap = (name: string, extra: Partial<McpToolSnapshot> = {}): McpToolSnapshot => ({
  name,
  description: `faz ${name}`,
  inputSchema: {
    type: 'object',
    properties: { pedido: { type: 'string' }, qtd: { type: 'integer', minimum: 1 } },
    required: ['pedido'],
    additionalProperties: false,
  },
  notice: null,
  ...extra,
});

const connection = (id: string, patch: Partial<McpConnectionRow> = {}): McpConnectionRow =>
  ({
    id,
    tenantId: TENANT,
    agentId: AGENT,
    gptmakerMcpId: null,
    name: 'ERP',
    description: 'Pedidos',
    url: 'https://mcp.exemplo.com/mcp',
    urlType: 'STREAMABLEHTTP',
    authType: 'HEADERS',
    headersEncrypted: JSON.stringify({ Authorization: SECRET }),
    disabledTools: ['criar'],
    toolsSnapshot: [snap('consultar'), snap('criar')],
    toolsTruncated: false,
    status: 'CONNECTED',
    lastError: null,
    createdAt: new Date('2026-12-09T10:00:00Z'),
    updatedAt: new Date(),
    ...patch,
  }) as McpConnectionRow;

function setup(rows: McpConnectionRow[] = [connection('c1')]) {
  const connections = {
    list: vi.fn(async (t: string, a: string) =>
      rows.filter((row) => row.tenantId === t && row.agentId === a),
    ),
  };
  const client = {
    callTool: vi.fn<(...args: unknown[]) => Promise<Record<string, unknown>>>(async () => ({
      content: [{ type: 'text', text: 'pedido 42: enviado' }],
    })),
  };
  return {
    runtime: new McpRuntimeService(
      connections as never,
      client as never,
      {
        ensureFresh: vi.fn(),
        providerFor: vi.fn(),
        markReauthRequired: vi.fn(),
      } as never,
    ),
    client,
    connections,
  };
}

describe('McpRuntimeService.offers', () => {
  it('oferece só as ferramentas ativas de conexões locais e conectadas', async () => {
    const { runtime } = setup([
      connection('c1'),
      connection('c2', { name: 'Com erro', status: 'ERROR' }),
      connection('c3', { name: 'Pendente', status: 'PENDING_AUTH' }),
      connection('c4', { name: 'Do GPTMaker', gptmakerMcpId: 'mcp-9' }),
      connection('c5', {
        name: 'Grande',
        disabledTools: [],
        toolsSnapshot: [snap('x', { notice: 'schema_too_large' })],
      }),
    ]);

    const offers = await runtime.offers(TENANT, AGENT);

    expect(offers.map((offer) => offer.name)).toEqual(['mcp_erp_consultar']);
    expect(offers[0]).toMatchObject({
      description: 'faz consultar',
      parameters: { type: 'object', required: ['pedido'] },
    });
  });

  it('não vê conexões de outro agente ou tenant', async () => {
    const { runtime } = setup();

    expect(await runtime.offers('outro', AGENT)).toEqual([]);
    expect(await runtime.offers(TENANT, 'outro')).toEqual([]);
  });

  it('não repete nomes reservados nem entre ferramentas', async () => {
    const { runtime } = setup([
      connection('c1', { disabledTools: [] }),
      connection('c2', { disabledTools: [], toolsSnapshot: [snap('consultar')] }),
    ]);

    const offers = await runtime.offers(TENANT, AGENT, ['mcp_erp_consultar']);

    const names = offers.map((offer) => offer.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain('mcp_erp_consultar');
  });

  it('esquema que não é objeto vira objeto vazio', async () => {
    const { runtime } = setup([
      connection('c1', {
        disabledTools: [],
        toolsSnapshot: [snap('a', { inputSchema: { type: 'string' } })],
      }),
    ]);

    expect((await runtime.offers(TENANT, AGENT))[0]!.parameters).toEqual({
      type: 'object',
      properties: {},
    });
  });
});

describe('McpRuntimeService.run', () => {
  it('chama a ferramenta no servidor da conexão do agente com o cabeçalho cifrado', async () => {
    const { runtime, client } = setup();

    const result = await runtime.run(TENANT, AGENT, 'mcp_erp_consultar', '{"pedido":"42"}');

    expect(result).toEqual({ text: 'pedido 42: enviado', outcome: 'ok' });
    expect(client.callTool).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://mcp.exemplo.com/mcp',
        headers: { Authorization: SECRET },
      }),
      'consultar',
      { pedido: '42' },
    );
  });

  it.each([
    ['nome que não foi oferecido', 'mcp_erp_inventada'],
    ['ferramenta desativada', 'mcp_erp_criar'],
  ])('%s: nada é executado', async (_nome, name) => {
    const { runtime, client } = setup();

    const result = await runtime.run(TENANT, AGENT, name, '{}');

    expect(result.outcome).toBe('not_found');
    expect(client.callTool).not.toHaveBeenCalled();
  });

  it('ferramenta de conexão de outro tenant não existe', async () => {
    const { runtime, client } = setup();

    const result = await runtime.run('outro', AGENT, 'mcp_erp_consultar', '{"pedido":"1"}');

    expect(result.outcome).toBe('not_found');
    expect(client.callTool).not.toHaveBeenCalled();
  });

  it('argumento obrigatório ausente: não chama o servidor e diz o campo, sem valores', async () => {
    const { runtime, client } = setup();

    const result = await runtime.run(TENANT, AGENT, 'mcp_erp_consultar', '{"qtd":"Maria 119999"}');

    expect(result.outcome).toBe('invalid');
    expect(result.text).toContain('pedido');
    expect(result.text).toContain('qtd');
    expect(result.text).not.toContain('Maria');
    expect(client.callTool).not.toHaveBeenCalled();
  });

  it.each([
    ['JSON inválido', '{pedido'],
    ['argumentos que não são objeto', '[1,2]'],
  ])('%s é erro de uso', async (_nome, raw) => {
    const { runtime, client } = setup();

    expect((await runtime.run(TENANT, AGENT, 'mcp_erp_consultar', raw)).outcome).toBe('invalid');
    expect(client.callTool).not.toHaveBeenCalled();
  });

  it('esquema que o conversor não entende não bloqueia: o servidor valida', async () => {
    const { runtime, client } = setup([
      connection('c1', {
        disabledTools: [],
        toolsSnapshot: [
          snap('a', { inputSchema: { type: 'object', properties: { x: { type: 'nao-existe' } } } }),
        ],
      }),
    ]);

    const result = await runtime.run(TENANT, AGENT, 'mcp_erp_a', '{"x":1}');

    expect(result.outcome).toBe('ok');
    expect(client.callTool).toHaveBeenCalled();
  });

  it('erro da própria ferramenta vira texto curto, sem a mensagem do servidor', async () => {
    const { runtime, client } = setup();
    client.callTool.mockResolvedValue({
      isError: true,
      content: [{ type: 'text', text: `falha interna em https://mcp.exemplo.com ${SECRET}` }],
    });

    const result = await runtime.run(TENANT, AGENT, 'mcp_erp_consultar', '{"pedido":"1"}');

    expect(result.outcome).toBe('failed');
    expect(result.text).not.toContain('mcp.exemplo.com');
    expect(result.text).not.toContain(SECRET);
  });

  it('tempo esgotado: o modelo recebe a orientação e a conversa segue', async () => {
    const { runtime, client } = setup();
    client.callTool.mockRejectedValue(new McpClientError('TIMEOUT', 'call'));

    const result = await runtime.run(TENANT, AGENT, 'mcp_erp_consultar', '{"pedido":"1"}');

    expect(result.outcome).toBe('timeout');
    expect(result.text).toContain('equipe vai confirmar');
  });

  it.each(['BLOCKED', 'UNAUTHORIZED', 'UNREACHABLE', 'PROTOCOL'] as const)(
    '%s: indisponível, sem URL, cabeçalho nem detalhe técnico',
    async (kind) => {
      const { runtime, client } = setup();
      client.callTool.mockRejectedValue(new McpClientError(kind, 'call'));

      const result = await runtime.run(TENANT, AGENT, 'mcp_erp_consultar', '{"pedido":"1"}');

      expect(result.outcome).toBe('unavailable');
      expect(result.text).toContain('não está disponível');
      expect(`${result.text}`).not.toMatch(/https?:|Bearer|segredo/);
    },
  );
});
