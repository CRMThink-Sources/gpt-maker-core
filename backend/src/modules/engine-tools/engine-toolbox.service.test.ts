import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../../shared/database/database.module';
import { metricsRegistry } from '../../shared/metrics/metrics';
import type { EngineInput } from '../engine';
import type { CrmToolsService } from '../crm-tools';
import { ApiCallError, type ApiIntentionCaller, type IntentionRunner } from '../intentions';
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

type FieldFixture = {
  name: string;
  jsonName: string;
  description: string;
  type: 'STRING';
  required: boolean;
};

const intention = (kind: 'BITRIX' | 'WEBHOOK', name: string) => ({
  id: randomUUID(),
  tenantId: TENANT,
  agentId: AGENT,
  kind,
  name,
  whenToUse: 'quando pedirem',
  fields: [] as FieldFixture[],
  responseMode: 'API',
  instructions: null,
});

/** `select(...).from(...).innerJoin(...).where(...).orderBy(...)` devolvendo as linhas dadas. */
function fakeDb(rows: unknown[]) {
  const chain = {
    from: () => chain,
    innerJoin: () => chain,
    where: () => chain,
    orderBy: async () => rows,
  };
  return { select: () => chain } as unknown as Database;
}
const row = (found: ReturnType<typeof intention>) => ({
  intention: found,
  agentName: 'Bruna',
  installationId: 1,
  tenantStatus: 'ACTIVE',
});
const call = (name: string, args: unknown = {}) => ({
  id: 'c1',
  type: 'function' as const,
  function: { name, arguments: JSON.stringify(args) },
});

function toolbox(
  found: ReturnType<typeof intention>[],
  parts: { runner?: object; api?: object; crm?: object; calls?: object } = {},
  timeouts = { crm: 20, api: 20, bitrix: 20 },
) {
  return new EngineToolboxService(
    fakeDb(found.map(row)),
    (parts.runner ?? {}) as IntentionRunner,
    (parts.api ?? {}) as ApiIntentionCaller,
    { callerFor: async () => ({ status: 'disabled' }), ...parts.crm } as unknown as CrmToolsService,
    (parts.calls ?? { record: async () => undefined }) as ToolCallRepository,
    timeouts,
  );
}

const never = () => new Promise<never>(() => undefined);

describe('EngineToolboxService.run: nunca lança', () => {
  it.each([
    ['intenção do Bitrix24', 'BITRIX', 'runner', 'executeBitrix'],
    ['API do cliente', 'WEBHOOK', 'api', 'call'],
  ] as const)('erro inesperado em %s vira texto amigável', async (_nome, kind, part, method) => {
    const found = intention(kind, 'Registrar pedido');
    const boom = {
      [method]: async () => {
        throw new Error('connect ECONNREFUSED 10.0.0.1:5432 senha=segredo');
      },
    };
    const reply = await toolbox([found], { [part]: boom })
      .run(call(intentionToolName(found)), input)
      .then((r) => r.content);
    expect(reply).toContain('Peça desculpas');
    expect(reply).not.toMatch(/ECONNREFUSED|10\.0\.0\.1|segredo/);
  });

  it('erro inesperado no CRM vira texto amigável', async () => {
    const reply = await toolbox([], {
      crm: {
        callerFor: async () => {
          throw new Error('banco fora senha=segredo');
        },
      },
    })
      .run(call('consultar_cliente'), input)
      .then((r) => r.content);
    expect(reply).toContain('Peça desculpas');
    expect(reply).not.toContain('segredo');
  });

  it('erro de rede da API do cliente (ApiCallError) não vaza o motivo', async () => {
    const found = intention('WEBHOOK', 'Consultar pedido');
    const reply = await toolbox([found], {
      api: {
        call: async () => {
          throw new ApiCallError('BLOCKED');
        },
      },
    })
      .run(call(intentionToolName(found)), input)
      .then((r) => r.content);
    expect(reply).toContain('não está disponível agora');
    expect(reply).not.toMatch(/BLOCKED|bloqueado/i);
  });
});

describe('EngineToolboxService.run: tempo esgotado (design D8)', () => {
  it('ação do Bitrix24 que não termina: o modelo recebe o aviso e a falha tardia é descartada', async () => {
    const found = intention('BITRIX', 'Registrar pedido');
    let rejectLate: (error: Error) => void = () => undefined;
    const runner = {
      executeBitrix: () =>
        new Promise((_, reject) => {
          rejectLate = reject;
        }),
    };
    const reply = await toolbox([found], { runner })
      .run(call(intentionToolName(found)), input)
      .then((r) => r.content);
    expect(reply).toContain('demorou demais');
    // Rejeição depois do tempo não pode virar erro não tratado do processo.
    const unhandled = vi.fn();
    process.once('unhandledRejection', unhandled);
    rejectLate(new Error('tardio'));
    await new Promise((done) => setTimeout(done, 20));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('API do cliente que não responde: texto de indisponibilidade', async () => {
    const found = intention('WEBHOOK', 'Consultar pedido');
    const reply = await toolbox([found], { api: { call: never } })
      .run(call(intentionToolName(found)), input)
      .then((r) => r.content);
    expect(reply).toContain('não está disponível agora');
  });

  it('CRM que não responde: o modelo segue sem os dados', async () => {
    const reply = await toolbox([], {
      crm: { callerFor: never },
    })
      .run(call('consultar_cliente'), input)
      .then((r) => r.content);
    expect(reply).toContain('sem eles');
  });
});

describe('log de cada ferramenta executada', () => {
  it('registra origem, nome, resultado e duração, sem argumentos nem retorno', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const found = intention('BITRIX', 'Registrar pedido');
    const runner = {
      executeBitrix: async () => ({ ok: true, message: 'RETORNO-SECRETO', results: [] }),
    };
    await toolbox([found], { runner })
      .run(call(intentionToolName(found), { campo: 'DADO-DO-CLIENTE' }), input)
      .then((r) => r.content);
    await toolbox([])
      .run(call('texto_do_cliente_'.repeat(8)), input)
      .then((r) => r.content);

    const entries = log.mock.calls.filter(([, msg]) => msg === 'ferramenta executada');
    log.mockRestore();
    expect(entries).toHaveLength(2);
    expect(entries[0]?.[0]).toMatchObject({
      tool: 'bitrix',
      toolName: intentionToolName(found),
      outcome: 'ok',
      agentId: AGENT,
    });
    expect(entries[0]?.[0]).toHaveProperty('durationMs');
    // Nome inventado pelo modelo não vai nem ao log.
    expect(entries[1]?.[0]).toMatchObject({
      tool: 'unknown',
      outcome: 'not_found',
      toolName: null,
    });
    expect(JSON.stringify(entries)).not.toMatch(/RETORNO-SECRETO|DADO-DO-CLIENTE|texto_do_cliente/);
  });
});

describe('registro da chamada no banco', () => {
  const recorder = () => {
    const saved: ToolCallEntry[] = [];
    return {
      saved,
      calls: {
        record: async (entry: ToolCallEntry) => {
          saved.push(entry);
        },
      },
    };
  };
  /** O registro é disparado sem espera: deixa a fila de microtarefas andar. */
  const settle = () => new Promise((done) => setTimeout(done, 5));

  it('grava origem, nome, resultado, duração, conversa e mensagem, sem argumentos nem retorno', async () => {
    const { saved, calls } = recorder();
    const found = intention('BITRIX', 'Registrar pedido');
    const runner = {
      executeBitrix: async () => ({ ok: true, message: 'RETORNO-SECRETO', results: [] }),
    };
    await toolbox([found], { runner, calls })
      .run(call(intentionToolName(found), { campo: 'DADO-DO-CLIENTE' }), input)
      .then((r) => r.content);
    await settle();

    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      tenantId: TENANT,
      agentId: AGENT,
      kind: 'bitrix',
      toolName: intentionToolName(found),
      outcome: 'ok',
      source: 'channel',
      messageId: 'msg-1',
    });
    expect(typeof saved[0]?.durationMs).toBe('number');
    expect(JSON.stringify(saved)).not.toMatch(/RETORNO-SECRETO|DADO-DO-CLIENTE/);
  });

  it('ferramenta inexistente: origem desconhecida e sem o nome que o modelo escreveu', async () => {
    const { saved, calls } = recorder();
    await toolbox([], { calls })
      .run(call('apagar_tudo_do_cliente_joao'), input)
      .then((r) => r.content);
    await settle();
    expect(saved[0]).toMatchObject({ kind: 'unknown', toolName: null, outcome: 'not_found' });
    expect(JSON.stringify(saved)).not.toContain('joao');
  });

  it('falha e tempo esgotado também são registrados', async () => {
    const { saved, calls } = recorder();
    const found = intention('WEBHOOK', 'Consultar pedido');
    await toolbox([found], { api: { call: never }, calls })
      .run(call(intentionToolName(found)), input)
      .then((r) => r.content);
    await toolbox([], {
      calls,
      crm: {
        callerFor: async () => {
          throw new Error('boom');
        },
      },
    })
      .run(call('consultar_cliente'), input)
      .then((r) => r.content);
    await settle();
    expect(saved.map((e) => [e.kind, e.outcome])).toEqual([
      ['api', 'timeout'],
      ['crm', 'failed'],
    ]);
  });

  it('exceção em intenção que existe é registrada com a origem e o nome dela, não como desconhecida', async () => {
    const { saved, calls } = recorder();
    const found = intention('BITRIX', 'Registrar pedido');
    const runner = {
      executeBitrix: async () => {
        throw new Error('boom');
      },
    };
    await toolbox([found], { runner, calls })
      .run(call(intentionToolName(found)), input)
      .then((r) => r.content);
    await settle();
    expect(saved[0]).toMatchObject({
      kind: 'bitrix',
      toolName: intentionToolName(found),
      outcome: 'failed',
    });
  });

  it('conversa de teste leva a origem de teste', async () => {
    const { saved, calls } = recorder();
    await toolbox([], { calls })
      .run(call('x'), { ...input, source: 'test' })
      .then((r) => r.content);
    await settle();
    expect(saved[0]?.source).toBe('test');
  });

  it('banco fora do ar não atrasa nem derruba a resposta', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const calls = {
      record: () => Promise.reject(new Error('banco fora senha=segredo')),
    };
    const reply = await toolbox([], { calls })
      .run(call('nao_existe'), input)
      .then((r) => r.content);
    await settle();
    const logged = warn.mock.calls.some(([, msg]) => msg === 'registro de ferramenta não gravado');
    warn.mockRestore();
    expect(reply).toContain('não existe');
    expect(logged).toBe(true);
  });

  it('gravador que lança de forma síncrona também não derruba a resposta', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const calls = {
      record: () => {
        throw new Error('sincrono');
      },
    };
    const reply = await toolbox([], { calls })
      .run(call('nao_existe'), input)
      .then((r) => r.content);
    await settle();
    warn.mockRestore();
    expect(reply).toContain('não existe');
  });
});

describe('métrica engine_tool_calls_total', () => {
  const sample = async (kind: string, outcome: string) => {
    const text = await metricsRegistry.getSingleMetricAsString('engine_tool_calls_total');
    const line = text
      .split('\n')
      .find((l) => l.startsWith(`engine_tool_calls_total{kind="${kind}",outcome="${outcome}"}`));
    return line ? Number(line.split(' ').at(-1)) : 0;
  };

  it('conta por origem e resultado, sem rótulo de tenant, agente, URL ou nome de intenção', async () => {
    const found = intention('BITRIX', 'Registrar pedido do Cliente Secreto');
    const runner = { executeBitrix: async () => ({ ok: true, message: 'Feito', results: [] }) };
    const before = {
      ok: await sample('bitrix', 'ok'),
      invalid: await sample('bitrix', 'invalid'),
      notFound: await sample('unknown', 'not_found'),
      timeout: await sample('bitrix', 'timeout'),
    };
    const box = toolbox([found], { runner });
    await box.run(call(intentionToolName(found)), input);
    await box.run(call(intentionToolName(found), 'nao-json'), input);
    await box.run(call('apagar_tudo'), input);
    await toolbox([found], { runner: { executeBitrix: never } })
      .run(call(intentionToolName(found)), input)
      .then((r) => r.content);

    expect(await sample('bitrix', 'ok')).toBe(before.ok + 1);
    // Argumento que não é objeto JSON válido não chama a ação.
    expect(await sample('bitrix', 'invalid')).toBe(before.invalid + 1);
    expect(await sample('unknown', 'not_found')).toBe(before.notFound + 1);
    expect(await sample('bitrix', 'timeout')).toBe(before.timeout + 1);

    const text = await metricsRegistry.metrics();
    const ours = text
      .split('\n')
      .filter((l) => /^engine_tool_(calls_total|duration_seconds)/.test(l));
    expect(ours.length).toBeGreaterThan(0);
    for (const line of ours) {
      expect(line).not.toMatch(new RegExp(`${TENANT}|${AGENT}|Secreto|tenant|agent|url`, 'i'));
      expect(line.match(/(\w+)="/g)?.every((label) => /^(kind|outcome|le)="$/.test(label))).toBe(
        true,
      );
    }
  });
});

describe('rastro da chamada (spec agent-response-trace)', () => {
  it('ação no Bitrix24: devolve argumentos, o texto do modelo e o retorno estruturado', async () => {
    const found = intention('BITRIX', 'Registrar qualificação');
    const results = [
      { type: 'TIMELINE_COMMENT', ok: true, result: { commentId: 540432, entityType: 'deal' } },
    ];
    const runner = { executeBitrix: async () => ({ ok: true, message: 'Feito.', results }) };

    const ran = await toolbox([found], { runner }).run(
      call(intentionToolName(found), { porte: 'médio' }),
      input,
    );

    expect(ran.content).toBe('Feito.');
    expect(ran.trace).toMatchObject({
      kind: 'bitrix',
      name: intentionToolName(found),
      outcome: 'ok',
      args: JSON.stringify({ porte: 'médio' }),
      output: 'Feito.',
    });
    expect(ran.trace?.durationMs).toBeGreaterThanOrEqual(0);
    expect(JSON.parse(ran.trace!.detail!)).toEqual(results);
  });

  it('API do cliente: o retorno vai ao rastro e a URL nunca', async () => {
    const found = {
      ...intention('WEBHOOK', 'Consultar pedido'),
      url: 'https://api.cliente.com/pedidos',
      headers: { Authorization: 'Bearer SEGREDO' },
    };
    const api = { call: async () => ({ body: '{"pedido": 7, "status": "ok"}', truncated: false }) };

    const ran = await toolbox([found], { api }).run(call(intentionToolName(found)), input);

    expect(ran.trace).toMatchObject({
      kind: 'api',
      outcome: 'ok',
      output: '{"pedido":7,"status":"ok"}',
      detail: null,
    });
    expect(JSON.stringify(ran.trace)).not.toMatch(/api\.cliente\.com|SEGREDO|Bearer/);
  });

  it('consulta ao CRM: origem crm e o nome fixo da ferramenta', async () => {
    const crm = {
      callerFor: async () => ({ status: 'ready', caller: {} }),
      identifyClientByDialog: async () => ({ outcome: 'ok', body: { nome: 'Maria' } }),
    };

    const ran = await toolbox([], { crm }).run(call('consultar_cliente'), input);

    expect(ran.trace).toMatchObject({
      kind: 'crm',
      name: 'consultar_cliente',
      outcome: 'ok',
      output: JSON.stringify({ nome: 'Maria' }),
    });
    expect(ran.reusable).toBe(true);
  });

  it('falha em intenção que existe: mantém origem e nome, sem o erro técnico', async () => {
    const found = intention('BITRIX', 'Registrar pedido');
    const runner = {
      executeBitrix: async () => {
        throw new Error('connect ECONNREFUSED 10.0.0.1');
      },
    };

    const ran = await toolbox([found], { runner }).run(call(intentionToolName(found)), input);

    expect(ran.trace).toMatchObject({
      kind: 'bitrix',
      name: intentionToolName(found),
      outcome: 'failed',
      detail: null,
    });
    expect(JSON.stringify(ran.trace)).not.toMatch(/ECONNREFUSED|10\.0\.0\.1/);
  });

  it('tempo esgotado: resultado timeout e o aviso que o modelo recebeu', async () => {
    const found = intention('BITRIX', 'Registrar pedido');

    const ran = await toolbox([found], { runner: { executeBitrix: never } }).run(
      call(intentionToolName(found)),
      input,
    );

    expect(ran.trace).toMatchObject({ kind: 'bitrix', outcome: 'timeout', output: ran.content });
  });

  it('argumento inválido: a ação não roda e o rastro guarda o que o modelo mandou', async () => {
    const found = intention('BITRIX', 'Registrar pedido');
    const executeBitrix = vi.fn();

    const ran = await toolbox([found], { runner: { executeBitrix } }).run(
      call(intentionToolName(found), 'isto-nao-e-json'),
      input,
    );

    expect(executeBitrix).not.toHaveBeenCalled();
    expect(ran.trace).toMatchObject({
      outcome: 'invalid',
      args: JSON.stringify('isto-nao-e-json'),
    });
  });

  it('duas chamadas juntas num campo: a ação não roda e o modelo recebe o que corrigir', async () => {
    // Incidente do staging: a segunda chamada (transferir) veio escrita dentro do texto do campo,
    // e só a primeira ferramenta rodava, com lixo no registro.
    const found = {
      ...intention('BITRIX', 'Registrar não qualificado'),
      fields: [
        {
          name: 'pergunta_1',
          jsonName: 'pergunta_1',
          description: '',
          type: 'STRING' as const,
          required: false,
        },
      ],
    };
    const executeBitrix = vi.fn();

    const ran = await toolbox([found], { runner: { executeBitrix } }).run(
      call(intentionToolName(found), {
        pergunta_1:
          'Londrina</pergunta_1>\n</invoke>\n<invoke name="transferir_para_atendente_45812b">',
      }),
      input,
    );

    expect(executeBitrix).not.toHaveBeenCalled();
    expect(ran.content).toContain('Chame cada ferramenta separadamente');
    expect(ran.trace).toMatchObject({ kind: 'bitrix', outcome: 'invalid' });
  });

  it('ferramenta inexistente: origem desconhecida e sem o nome que o modelo escreveu', async () => {
    const ran = await toolbox([]).run(call('apagar_tudo_do_cliente_joao'), input);

    expect(ran.trace).toMatchObject({ kind: 'unknown', name: null, outcome: 'not_found' });
    expect(JSON.stringify(ran.trace)).not.toContain('joao');
    expect(ran.reusable).toBe(false);
  });

  it('o registro de metadados continua sem argumentos, retorno nem detalhe', async () => {
    const saved: ToolCallEntry[] = [];
    const calls = { record: async (entry: ToolCallEntry) => void saved.push(entry) };
    const found = intention('BITRIX', 'Registrar pedido');
    const runner = {
      executeBitrix: async () => ({
        ok: true,
        message: 'RETORNO-SECRETO',
        results: [{ ok: true }],
      }),
    };

    await toolbox([found], { runner, calls }).run(
      call(intentionToolName(found), { campo: 'DADO-DO-CLIENTE' }),
      input,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(Object.keys(saved[0]!).sort()).toEqual(
      [
        'agentId',
        'durationMs',
        'kind',
        'messageId',
        'outcome',
        'source',
        'tenantId',
        'toolName',
      ].sort(),
    );
    expect(JSON.stringify(saved)).not.toMatch(/RETORNO-SECRETO|DADO-DO-CLIENTE/);
  });
});

describe('EngineToolboxService.offers: nome que o cliente usa', () => {
  it('com CRM habilitado, só consultar_cliente leva o nome da intenção de sistema', async () => {
    const t = toolbox([], { crm: { callerFor: async () => ({ status: 'ok', caller: {} }) } });

    const offered = await t.offers({ tenantId: 't', agentId: 'a' } as EngineInput);

    expect(offered.map((o) => [o.tool.function.name, o.label])).toEqual([
      ['consultar_cliente', 'Consultar cliente no CRM'],
      ['negocios_do_cliente', undefined],
      ['etapas_do_funil', undefined],
    ]);
  });

  it('com CRM desabilitado não oferece nem rotula ferramentas de CRM', async () => {
    const t = toolbox([]);

    expect(await t.offers({ tenantId: 't', agentId: 'a' } as EngineInput)).toEqual([]);
  });
});
