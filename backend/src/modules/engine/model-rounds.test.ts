import { describe, expect, it } from 'vitest';
import { OpenRouterChatError } from '../models';
import { EngineError } from './engine.errors';
import type { ToolTrace } from './internal-extensions';
import { failureReasonOf, failureTools, newSink, parseRounds } from './model-rounds';

describe('failureReasonOf', () => {
  it.each([
    [new OpenRouterChatError('INVALID_RESPONSE', 'o modelo respondeu vazio'), 'EMPTY_RESPONSE'],
    [new OpenRouterChatError('TIMEOUT', 'tempo'), 'PROVIDER_UNAVAILABLE'],
    [new OpenRouterChatError('UPSTREAM', '502'), 'PROVIDER_UNAVAILABLE'],
    [new OpenRouterChatError('RATE_LIMITED', '429'), 'PROVIDER_UNAVAILABLE'],
    [new OpenRouterChatError('VALIDATION', 'recusou'), 'PROVIDER_REJECTED'],
    [new OpenRouterChatError('UNAUTHORIZED', 'chave'), 'PROVIDER_REJECTED'],
    [new EngineError('NOT_CONFIGURED', 'sem chave'), 'NOT_CONFIGURED'],
    [new EngineError('NOT_READY', 'ciclos'), 'TOOL_ROUNDS_EXCEEDED'],
    [new Error('qualquer'), 'UNKNOWN'],
    ['texto solto', 'UNKNOWN'],
  ] as const)('%s → %s', (error, expected) => {
    expect(failureReasonOf(error)).toBe(expected);
  });
});

describe('failureTools', () => {
  it('guarda só tipo, nome, resultado e duração: nunca argumento nem retorno', () => {
    const trace: ToolTrace = {
      kind: 'crm',
      name: 'consultar_cliente',
      outcome: 'ok',
      durationMs: 12,
      args: '{"cpf":"123"}',
      output: 'dados do cliente',
      detail: 'detalhe',
    };

    const [tool] = failureTools([trace]);

    expect(tool).toEqual({ kind: 'crm', name: 'consultar_cliente', outcome: 'ok', durationMs: 12 });
    expect(JSON.stringify(tool)).not.toContain('123');
    expect(JSON.stringify(tool)).not.toContain('dados do cliente');
  });
});

describe('parseRounds e newSink', () => {
  it('lista gravada volta como está; ausente ou fora do formato vira nulo', () => {
    expect(parseRounds([{ step: 'first' }])).toEqual([{ step: 'first' }]);
    expect(parseRounds(null)).toBeNull();
    expect(parseRounds('texto')).toBeNull();
  });

  it('cada sink começa vazio e independente', () => {
    const a = newSink();
    a.rounds.push({
      step: 'first',
      finishReason: 'stop',
      promptTokens: 1,
      completionTokens: 1,
      durationMs: 1,
      toolCalls: 0,
    });

    expect(newSink().rounds).toEqual([]);
    expect(newSink().tools).toEqual([]);
  });
});
