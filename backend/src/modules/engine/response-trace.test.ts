import { describe, expect, it } from 'vitest';
import type { ToolTrace } from './internal-extensions';
import {
  TRACE_LIMITS,
  buildTraceBlobs,
  parseLookup,
  parsePromptBlob,
  parseTraceBlob,
  storedKnowledge,
  storedPrompt,
  storedTools,
  type StoredTraceKnowledge,
  type StoredTraceTool,
} from './response-trace';

const tool = (over: Partial<ToolTrace> = {}): ToolTrace => ({
  kind: 'bitrix',
  name: 'registrar_qualificacao_604da7',
  outcome: 'ok',
  durationMs: 1057,
  args: '{"porte":"médio"}',
  output: 'Feito.',
  detail: '[{"type":"TIMELINE_COMMENT","ok":true}]',
  ...over,
});

describe('trechos no rastro', () => {
  it('guarda treinamento, distância e o texto enviado ao modelo', () => {
    expect(
      storedKnowledge([
        { trainingId: 't-1', distance: 0.12, content: 'Horário: 9h às 18h', origin: 'LEXICAL' },
      ]),
    ).toEqual([
      {
        trainingId: 't-1',
        distance: 0.12,
        origin: 'LEXICAL',
        content: 'Horário: 9h às 18h',
        truncated: false,
      },
    ]);
  });

  it('corta o trecho longo no limite e marca o corte', () => {
    const [saved] = storedKnowledge([
      {
        trainingId: 't-1',
        distance: 0.3,
        content: 'a'.repeat(TRACE_LIMITS.snippet + 50),
        origin: 'VECTOR',
      },
    ]);

    expect(saved!.content).toHaveLength(TRACE_LIMITS.snippet);
    expect(saved!.truncated).toBe(true);
  });

  it('sem trecho a lista é vazia', () => {
    expect(storedKnowledge([])).toEqual([]);
  });
});

describe('ferramentas no rastro', () => {
  it('guarda a chamada completa quando cabe nos limites', () => {
    expect(storedTools([tool()])).toEqual([
      {
        kind: 'bitrix',
        name: 'registrar_qualificacao_604da7',
        outcome: 'ok',
        durationMs: 1057,
        args: '{"porte":"médio"}',
        output: 'Feito.',
        detail: '[{"type":"TIMELINE_COMMENT","ok":true}]',
        truncated: false,
      },
    ]);
  });

  it.each([
    ['argumentos', { args: 'x'.repeat(TRACE_LIMITS.args + 1) }, 'args', TRACE_LIMITS.args],
    ['retorno', { output: 'x'.repeat(TRACE_LIMITS.output + 1) }, 'output', TRACE_LIMITS.output],
    ['detalhe', { detail: 'x'.repeat(TRACE_LIMITS.detail + 1) }, 'detail', TRACE_LIMITS.detail],
  ] as const)('corta %s no limite e marca o corte', (_nome, over, field, max) => {
    const [saved] = storedTools([tool(over)]);

    expect(saved![field]).toHaveLength(max);
    expect(saved!.truncated).toBe(true);
  });

  it('não deixa meio emoji no fim do texto cortado', () => {
    const output = 'a'.repeat(TRACE_LIMITS.output - 1) + '😀';
    const [saved] = storedTools([tool({ output })]);

    expect(saved!.output).toBe('a'.repeat(TRACE_LIMITS.output - 1));
    expect(() => JSON.parse(JSON.stringify(saved))).not.toThrow();
    expect(saved!.truncated).toBe(true);
  });

  it('ferramenta inexistente fica sem nome', () => {
    const [saved] = storedTools([tool({ kind: 'unknown', name: null, outcome: 'not_found' })]);

    expect(saved).toMatchObject({ kind: 'unknown', name: null, outcome: 'not_found' });
  });

  it('mantém a ordem de execução', () => {
    const saved = storedTools([tool({ name: 'primeira' }), tool({ name: 'segunda' })]);

    expect(saved.map((t) => t.name)).toEqual(['primeira', 'segunda']);
  });
});

describe('forma gravada', () => {
  it('resposta sem trecho nem ferramenta grava duas listas vazias, não nada', () => {
    expect(buildTraceBlobs([], [])).toEqual({ knowledge: '[]', tools: '[]' });
  });

  it('o que foi gravado volta igual na leitura', () => {
    const blobs = buildTraceBlobs(
      [{ trainingId: 't-1', distance: 0.2, content: 'texto', origin: 'BOTH' }],
      [tool()],
    );

    expect(parseTraceBlob<StoredTraceKnowledge>(blobs.knowledge)[0]).toMatchObject({
      trainingId: 't-1',
      content: 'texto',
      origin: 'BOTH',
    });
    expect(parseTraceBlob<StoredTraceTool>(blobs.tools)[0]).toMatchObject({
      name: 'registrar_qualificacao_604da7',
      output: 'Feito.',
    });
  });

  it.each(['', 'não é json', '{"a":1}', 'null'])('valor ilegível (%j) vira lista vazia', (raw) => {
    expect(parseTraceBlob(raw)).toEqual([]);
  });
});

const sent = (over: Partial<Parameters<typeof storedPrompt>[0]> = {}) => ({
  system: 'Você é Ana, atendente de vendas.',
  model: 'anthropic/claude-haiku-5.5',
  maxTokens: 1024,
  historyMessages: 4,
  tools: ['registrar_duvida_cea7cc', 'transferir_para_atendente_45812b'],
  ...over,
});

describe('prompt enviado no rastro', () => {
  it('guarda o prompt como foi enviado, com modelo, limite, histórico e nomes das ferramentas', () => {
    expect(storedPrompt(sent())).toEqual({
      system: 'Você é Ana, atendente de vendas.',
      truncated: false,
      model: 'anthropic/claude-haiku-5.5',
      maxTokens: 1024,
      historyMessages: 4,
      tools: ['registrar_duvida_cea7cc', 'transferir_para_atendente_45812b'],
    });
  });

  it('corta o prompt no limite e avisa que foi cortado', () => {
    const saved = storedPrompt(sent({ system: 'x'.repeat(TRACE_LIMITS.prompt + 10) }));

    expect(saved.system).toHaveLength(TRACE_LIMITS.prompt);
    expect(saved.truncated).toBe(true);
  });

  it('não deixa meio emoji no fim do prompt cortado', () => {
    const saved = storedPrompt(sent({ system: 'a'.repeat(TRACE_LIMITS.prompt - 1) + '😀' }));

    expect(saved.system).toBe('a'.repeat(TRACE_LIMITS.prompt - 1));
    expect(() => JSON.parse(JSON.stringify(saved))).not.toThrow();
    expect(saved.truncated).toBe(true);
  });

  it('o rastro leva o blob do prompt só quando ele existe', () => {
    expect(buildTraceBlobs([], [])).not.toHaveProperty('prompt');

    const blobs = buildTraceBlobs([], [], sent());

    expect(parsePromptBlob(blobs.prompt!)).toMatchObject({
      system: 'Você é Ana, atendente de vendas.',
      model: 'anthropic/claude-haiku-5.5',
      historyMessages: 4,
    });
  });

  it.each([
    '',
    'não é json',
    'null',
    '[]',
    '{"system":1}',
    '{"system":"ok"}',
    JSON.stringify({ ...storedPrompt(sent()), tools: 'não é lista' }),
  ])('valor ilegível ou fora do formato (%j) vira nulo', (raw) => {
    expect(parsePromptBlob(raw)).toBeNull();
  });
});

describe('resultado da busca no rastro', () => {
  it.each([
    [{ limit: 0.6, nearest: 0.2, empty: null }],
    [{ limit: 0.6, nearest: 0.68, empty: 'ABOVE_LIMIT' }],
    [{ limit: 0.6, nearest: null, empty: 'NONE_INDEXED' }],
    [{ limit: 0.6, nearest: null, empty: 'FAILED' }],
    [{ limit: 0.6, nearest: null, empty: 'NO_TEXT' }],
  ])('lê o que foi gravado (%j)', (raw) => {
    expect(parseLookup(raw)).toEqual(raw);
  });

  it.each([
    null,
    undefined,
    'texto',
    [],
    {},
    { limit: '0.6', nearest: null, empty: null },
    { limit: 0.6, nearest: 'x', empty: null },
    { limit: 0.6, nearest: null, empty: 'OUTRO' },
    { limit: 0.6, nearest: null },
  ])('ausente ou fora do formato (%j) vira nulo', (raw) => {
    expect(parseLookup(raw)).toBeNull();
  });
});
