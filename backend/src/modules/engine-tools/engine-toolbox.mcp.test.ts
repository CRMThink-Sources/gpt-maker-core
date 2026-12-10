import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../../shared/database/database.module';
import type { McpRuntimeService } from '../agent-mcp';
import { TEST_DIALOG_PREFIX } from '../agent-test';
import type { CrmToolsService } from '../crm-tools';
import type { EngineInput } from '../engine';
import type { ApiIntentionCaller, IntentionRunner } from '../intentions';
import { EngineToolboxService } from './engine-toolbox.service';
import { intentionToolName } from './intention-tools';
import type { ToolCallEntry, ToolCallRepository } from './tool-call.repository';

const TENANT = randomUUID();
const AGENT = randomUUID();
const input = {
  tenantId: TENANT,
  agentId: AGENT,
  contextId: `${TENANT}:dialogo-1`,
  chatName: 'Maria',
  messageId: 'msg-1',
  source: 'channel',
} as EngineInput;

const intention = (name: string) => ({
  id: randomUUID(),
  tenantId: TENANT,
  agentId: AGENT,
  kind: 'WEBHOOK',
  name,
  whenToUse: 'quando pedirem',
  fields: [],
  responseMode: 'API',
  instructions: null,
});

function fakeDb(found: ReturnType<typeof intention>[]) {
  const rows = found.map((i) => ({
    intention: i,
    agentName: 'Bruna',
    installationId: 1,
    tenantStatus: 'ACTIVE',
  }));
  const chain = {
    from: () => chain,
    innerJoin: () => chain,
    where: () => chain,
    orderBy: async () => rows,
  };
  return { select: () => chain } as unknown as Database;
}

const call = (name: string, args: unknown = {}) => ({
  id: 'c1',
  type: 'function' as const,
  function: { name, arguments: JSON.stringify(args) },
});

function setup(found: ReturnType<typeof intention>[] = [], mcp?: Partial<McpRuntimeService>) {
  const saved: ToolCallEntry[] = [];
  const api = { call: vi.fn() };
  const toolbox = new EngineToolboxService(
    fakeDb(found),
    {} as IntentionRunner,
    api as unknown as ApiIntentionCaller,
    { callerFor: async () => ({ status: 'disabled' }) } as unknown as CrmToolsService,
    { record: async (entry: ToolCallEntry) => void saved.push(entry) } as ToolCallRepository,
    { crm: 50, api: 50, bitrix: 50, mcp: 50 },
    mcp as McpRuntimeService | undefined,
  );
  return { toolbox, saved, api };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('EngineToolboxService: ferramentas MCP', () => {
  it('oferece as ferramentas MCP ao lado das intenções, com o esquema do servidor', async () => {
    const offers = vi.fn(async () => [
      {
        name: 'mcp_erp_consultar',
        label: 'consultar',
        description: 'Consulta o pedido',
        parameters: { type: 'object', properties: { pedido: { type: 'string' } } },
      },
    ]);
    const found = intention('Registrar lead');
    const { toolbox } = setup([found], { offers });

    const tools = await toolbox.definitions(input);

    expect(tools.map((t) => t.function.name)).toEqual([
      intentionToolName(found),
      'mcp_erp_consultar',
    ]);
    expect(tools[1]!.function).toMatchObject({
      description: 'Consulta o pedido',
      parameters: { properties: { pedido: { type: 'string' } } },
    });
    // Os nomes de CRM e de intenção ficam reservados para as MCP não colidirem.
    expect(offers).toHaveBeenCalledWith(
      TENANT,
      AGENT,
      expect.arrayContaining([intentionToolName(found)]),
    );
  });

  it('oferece o nome que o cliente usa: intenção pelo nome, MCP pelo nome no servidor', async () => {
    const found = intention('Registrar lead');
    const { toolbox } = setup([found], {
      offers: async () => [
        { name: 'mcp_erp_consultar', label: 'consultar', description: 'd', parameters: {} },
      ],
    });

    const offered = await toolbox.offers(input);

    expect(offered.map((o) => [o.tool.function.name, o.label])).toEqual([
      [intentionToolName(found), 'Registrar lead'],
      ['mcp_erp_consultar', 'consultar'],
    ]);
  });

  it('sem ferramenta MCP e sem intenção, segue sem ferramentas', async () => {
    const { toolbox } = setup([], { offers: async () => [] });

    expect(await toolbox.definitions(input)).toEqual([]);
  });

  it('falha ao ler as ferramentas MCP não derruba a conversa', async () => {
    const found = intention('Registrar lead');
    const { toolbox } = setup([found], {
      offers: async () => {
        throw new Error('banco fora');
      },
    });

    const tools = await toolbox.definitions(input);

    expect(tools.map((t) => t.function.name)).toEqual([intentionToolName(found)]);
  });

  it('executa a ferramenta, devolve o texto, não reaproveita o resultado e registra a origem mcp', async () => {
    const run = vi.fn(async () => ({ text: 'pedido 42: enviado', outcome: 'ok' as const }));
    const { toolbox, saved } = setup([], { run });

    const result = await toolbox.run(call('mcp_erp_consultar', { pedido: '42' }), input);
    await settle();

    expect(run).toHaveBeenCalledWith(
      TENANT,
      AGENT,
      'mcp_erp_consultar',
      '{"pedido":"42"}',
      expect.any(Array),
    );
    expect(result).toMatchObject({
      content: 'pedido 42: enviado',
      reusable: false,
      trace: {
        kind: 'mcp',
        name: 'mcp_erp_consultar',
        outcome: 'ok',
        output: 'pedido 42: enviado',
      },
    });
    expect(saved[0]).toMatchObject({
      kind: 'mcp',
      toolName: 'mcp_erp_consultar',
      outcome: 'ok',
      source: 'channel',
    });
    // O registro nunca leva argumentos nem retorno.
    expect(JSON.stringify(saved[0])).not.toContain('pedido 42');
  });

  it('chat de teste: executa de verdade, sem simular', async () => {
    const run = vi.fn(async () => ({ text: 'executou', outcome: 'ok' as const }));
    const { toolbox, saved } = setup([], { run });
    const testInput = {
      ...input,
      contextId: `${TENANT}:${TEST_DIALOG_PREFIX}abc`,
      source: 'test',
    } as EngineInput;

    const result = await toolbox.run(call('mcp_erp_consultar'), testInput);
    await settle();

    expect(run).toHaveBeenCalledOnce();
    expect(result.content).toBe('executou');
    expect(saved[0]).toMatchObject({ kind: 'mcp', source: 'test' });
  });

  it('nome mcp_ que o modelo inventou conta como desconhecido e o nome não é gravado', async () => {
    const run = vi.fn(async () => ({
      text: 'Essa ferramenta não existe.',
      outcome: 'not_found' as const,
    }));
    const { toolbox, saved } = setup([], { run });

    const result = await toolbox.run(call('mcp_texto_do_cliente_final'), input);
    await settle();

    expect(result.trace).toMatchObject({ kind: 'unknown', name: null, outcome: 'not_found' });
    expect(saved[0]).toMatchObject({ kind: 'unknown', toolName: null });
  });

  it('servidor que não responde: o modelo recebe o texto de espera, sem derrubar', async () => {
    const run = vi.fn(() => new Promise<never>(() => undefined));
    const { toolbox } = setup([], { run });

    const result = await toolbox.run(call('mcp_erp_consultar'), input);

    expect(result.content).toContain('equipe vai confirmar');
    expect(result.trace).toMatchObject({ kind: 'mcp', outcome: 'timeout' });
  });

  it('erro inesperado no runtime vira texto amigável e não grava o nome (pode ser inventado)', async () => {
    const { toolbox } = setup([], {
      run: async () => {
        throw new Error('boom https://mcp.exemplo.com Bearer x');
      },
    });

    const result = await toolbox.run(call('mcp_erp_consultar'), input);

    expect(result.content).not.toMatch(/boom|https?:|Bearer/);
    expect(result.trace).toMatchObject({ kind: 'unknown', name: null, outcome: 'failed' });
  });

  it('a intenção tem prioridade sobre o prefixo mcp_ (nome de intenção igual)', async () => {
    const found = intention('mcp erp consultar');
    const run = vi.fn();
    const { toolbox, api } = setup([found], { run });
    api.call.mockResolvedValue({ status: 200, body: '{}', truncated: false });

    await toolbox.run(call(intentionToolName(found)), input);

    expect(run).not.toHaveBeenCalled();
    expect(api.call).toHaveBeenCalled();
  });

  it('sem o runtime MCP, nome mcp_ é ferramenta inexistente', async () => {
    const { toolbox } = setup([], undefined);

    const result = await toolbox.run(call('mcp_erp_consultar'), input);

    expect(result.trace).toMatchObject({ kind: 'unknown', outcome: 'not_found' });
  });
});
