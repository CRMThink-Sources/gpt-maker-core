import { describe, expect, it } from 'vitest';
import { OpenRouterError } from './openrouter.errors';
import { normalizeCatalog, parseCapabilities, parseTokenPrice } from './openrouter.normalize';

describe('parseTokenPrice', () => {
  it.each([
    ['0.0000004', 0.0000004],
    ['0', 0],
    [0.000002, 0.000002],
    [' 0.5 ', 0.5],
  ])('converte %j em %s', (value, esperado) => {
    expect(parseTokenPrice(value)).toBe(esperado);
  });

  it.each([undefined, null, '', '  ', 'abc', '-1', -1, Number.NaN, Number.POSITIVE_INFINITY, {}])(
    'trata %j como preço inválido',
    (value) => {
      expect(parseTokenPrice(value)).toBeNull();
    },
  );
});

describe('normalizeCatalog', () => {
  const item = (over: Record<string, unknown> = {}) => ({
    id: 'openai/gpt-4.1-mini',
    name: 'OpenAI: GPT-4.1 Mini',
    context_length: 1_047_576,
    pricing: { prompt: '0.0000004', completion: '0.0000016' },
    ...over,
  });

  it('normaliza preço por token, contexto e disponibilidade', () => {
    expect(normalizeCatalog({ data: [item()] })).toEqual([
      {
        id: 'openai/gpt-4.1-mini',
        name: 'OpenAI: GPT-4.1 Mini',
        contextLength: 1_047_576,
        pricePromptUsd: 0.0000004,
        priceCompletionUsd: 0.0000016,
        available: true,
        capabilities: null,
      },
    ]);
  });

  it('marca como indisponível o modelo sem preço ou com preço variável', () => {
    const result = normalizeCatalog({
      data: [
        item({ id: 'a/sem-preco', pricing: undefined }),
        item({ id: 'b/variavel', pricing: { prompt: '-1', completion: '-1' } }),
        item({ id: 'c/so-entrada', pricing: { prompt: '0.000001' } }),
      ],
    });
    expect(result.map((m) => m.available)).toEqual([false, false, false]);
    expect(result[2]).toMatchObject({ pricePromptUsd: 0.000001, priceCompletionUsd: null });
  });

  it('aceita modelo gratuito como disponível', () => {
    const [free] = normalizeCatalog({
      data: [item({ pricing: { prompt: '0', completion: '0' } })],
    });
    expect(free).toMatchObject({ pricePromptUsd: 0, priceCompletionUsd: 0, available: true });
  });

  it('usa o id como nome quando o nome falta e ignora contexto inválido', () => {
    const [model] = normalizeCatalog({ data: [item({ name: '', context_length: -5 })] });
    expect(model).toMatchObject({ name: 'openai/gpt-4.1-mini', contextLength: null });
  });

  it('ignora item sem id e mantém o primeiro de um id repetido', () => {
    const result = normalizeCatalog({
      data: [item({ id: undefined }), item({ name: 'Primeiro' }), item({ name: 'Repetido' }), null],
    });
    expect(result).toHaveLength(1);
    expect(result[0]?.name).toBe('Primeiro');
  });

  it.each([null, undefined, {}, { data: 'x' }, []])('recusa resposta sem lista: %j', (payload) => {
    expect(() => normalizeCatalog(payload)).toThrow(OpenRouterError);
  });
});

describe('parseCapabilities', () => {
  const arch = { input_modalities: ['text', 'image'], output_modalities: ['text'] };

  it('com tools na lista, suporta ferramentas', () => {
    expect(parseCapabilities(['tools', 'reasoning', 'temperature'], arch)).toEqual({
      supportsTools: true,
      reasoning: true,
      structuredOutputs: false,
      parameters: ['reasoning', 'temperature', 'tools'],
      inputModalities: ['image', 'text'],
      outputModalities: ['text'],
    });
  });

  it('lista presente sem tools: não suporta ferramentas', () => {
    expect(parseCapabilities(['temperature'], arch)).toMatchObject({ supportsTools: false });
  });

  it('lista vazia: não suporta ferramentas (informado, não desconhecido)', () => {
    expect(parseCapabilities([], undefined)).toMatchObject({
      supportsTools: false,
      parameters: [],
      inputModalities: [],
    });
  });

  it.each([undefined, null, 'tools', {}])('%j sem lista de parâmetros é desconhecido', (value) => {
    expect(parseCapabilities(value, arch)).toBeNull();
  });

  it('ignora modalidades inválidas e repetidas', () => {
    expect(
      parseCapabilities(['tools'], {
        input_modalities: ['text', 'text', 3],
        output_modalities: 'x',
      }),
    ).toMatchObject({ inputModalities: ['text'], outputModalities: [] });
  });
});

describe('normalizeCatalog com capacidades', () => {
  it('lê supported_parameters e architecture do item', () => {
    const [m] = normalizeCatalog({
      data: [
        {
          id: 'a/b',
          pricing: { prompt: '0.1', completion: '0.2' },
          supported_parameters: ['tools', 'structured_outputs'],
          architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        },
      ],
    });
    expect(m?.capabilities).toMatchObject({ supportsTools: true, structuredOutputs: true });
  });
});
