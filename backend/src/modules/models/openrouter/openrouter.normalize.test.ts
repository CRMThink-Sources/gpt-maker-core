import { describe, expect, it } from 'vitest';
import { OpenRouterError } from './openrouter.errors';
import { normalizeCatalog, parseTokenPrice } from './openrouter.normalize';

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
