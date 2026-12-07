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

const TENANT = randomUUID();
const AGENT = randomUUID();
const input = {
  tenantId: TENANT,
  agentId: AGENT,
  contextId: `${TENANT}:dialogo-1`,
  chatName: 'Maria',
} as EngineInput;

const intention = (kind: 'BITRIX' | 'WEBHOOK', name: string) => ({
  id: randomUUID(),
  tenantId: TENANT,
  agentId: AGENT,
  kind,
  name,
  whenToUse: 'quando pedirem',
  fields: [],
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
  parts: { runner?: object; api?: object; crm?: object } = {},
  timeouts = { crm: 20, api: 20, bitrix: 20 },
) {
  return new EngineToolboxService(
    fakeDb(found.map(row)),
    (parts.runner ?? {}) as IntentionRunner,
    (parts.api ?? {}) as ApiIntentionCaller,
    { callerFor: async () => ({ status: 'disabled' }), ...parts.crm } as unknown as CrmToolsService,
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
    const reply = await toolbox([found], { [part]: boom }).run(
      call(intentionToolName(found)),
      input,
    );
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
    }).run(call('consultar_cliente'), input);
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
    }).run(call(intentionToolName(found)), input);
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
    const reply = await toolbox([found], { runner }).run(call(intentionToolName(found)), input);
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
    const reply = await toolbox([found], { api: { call: never } }).run(
      call(intentionToolName(found)),
      input,
    );
    expect(reply).toContain('não está disponível agora');
  });

  it('CRM que não responde: o modelo segue sem os dados', async () => {
    const reply = await toolbox([], {
      crm: { callerFor: never },
    }).run(call('consultar_cliente'), input);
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
    await toolbox([found], { runner }).run(
      call(intentionToolName(found), { campo: 'DADO-DO-CLIENTE' }),
      input,
    );
    await toolbox([]).run(call('x'.repeat(200)), input);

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
    expect(entries[1]?.[0]).toMatchObject({ tool: 'unknown', outcome: 'not_found' });
    expect((entries[1]?.[0] as { toolName: string }).toolName).toHaveLength(80);
    expect(JSON.stringify(entries)).not.toMatch(/RETORNO-SECRETO|DADO-DO-CLIENTE/);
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
    await toolbox([found], { runner: { executeBitrix: never } }).run(
      call(intentionToolName(found)),
      input,
    );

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
