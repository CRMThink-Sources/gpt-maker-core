import { describe, expect, it } from 'vitest';
import {
  intentionToolDefinition,
  intentionToolName,
  parseIntentionArguments,
} from './intention-tools';

type Row = Parameters<typeof intentionToolDefinition>[0];
const field = (jsonName: string, type: Row['fields'][number]['type'], required = true) => ({
  name: jsonName,
  jsonName,
  description: `campo ${jsonName}`,
  type,
  required,
});
const intention = (overrides: Partial<Row> = {}): Row =>
  ({
    id: 'a1b2c3d4-0000-4000-8000-000000000001',
    name: 'Registrar pedido',
    whenToUse: 'Quando o cliente fizer um pedido',
    fields: [field('nome', 'STRING'), field('quantidade', 'NUMBER', false)],
    ...overrides,
  }) as Row;

describe('nome da ferramenta', () => {
  it('usa o nome sem acento e o início do id', () => {
    expect(intentionToolName(intention({ name: 'Número do pedido' }))).toBe(
      'numero_do_pedido_a1b2c3',
    );
  });

  it('respeita o limite de 64 caracteres e o conjunto aceito pelo provedor', () => {
    const name = intentionToolName(intention({ name: 'Á'.repeat(300) + ' ção/!?' }));
    expect(name.length).toBeLessThanOrEqual(64);
    expect(name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  });

  it('nome sem letras ou números ainda gera um nome válido', () => {
    expect(intentionToolName(intention({ name: '???' }))).toBe('intencao_a1b2c3');
  });

  it('intenções de nome igual não colidem porque o id entra no nome', () => {
    const a = intentionToolName(intention({ id: 'aaaaaa00-0000-4000-8000-000000000001' }));
    const b = intentionToolName(intention({ id: 'bbbbbb00-0000-4000-8000-000000000001' }));
    expect(a).not.toBe(b);
  });
});

describe('esquema da ferramenta', () => {
  it('descreve com o texto de quando usar e lista só os obrigatórios em required', () => {
    const tool = intentionToolDefinition(intention());
    expect(tool.function.description).toBe('Quando o cliente fizer um pedido');
    expect(tool.function.parameters).toMatchObject({
      type: 'object',
      required: ['nome'],
      additionalProperties: false,
      properties: {
        nome: { type: 'string', description: 'campo nome' },
        quantidade: { type: 'number' },
      },
    });
  });

  it.each([
    ['STRING', { type: 'string' }],
    ['NUMBER', { type: 'number' }],
    ['BOOLEAN', { type: 'boolean' }],
    ['DATE', { type: 'string', format: 'date' }],
    ['DATE_TIME', { type: 'string', format: 'date-time' }],
    ['URL', { type: 'string', format: 'uri' }],
  ] as const)('campo %s vira %j', (type, expected) => {
    const tool = intentionToolDefinition(intention({ fields: [field('x', type)] }));
    expect(
      (tool.function.parameters as { properties: Record<string, unknown> }).properties.x,
    ).toMatchObject(expected);
  });

  it('campo sem descrição usa o nome', () => {
    const tool = intentionToolDefinition(
      intention({ fields: [{ ...field('x', 'STRING'), description: '  ' }] }),
    );
    expect(
      (tool.function.parameters as { properties: Record<string, { description: string }> })
        .properties.x!.description,
    ).toBe('x');
  });
});

describe('argumentos do modelo', () => {
  const rows = intention({
    fields: [
      field('nome', 'STRING'),
      field('quantidade', 'NUMBER', false),
      field('urgente', 'BOOLEAN', false),
      field('dia', 'DATE', false),
      field('quando', 'DATE_TIME', false),
      field('site', 'URL', false),
    ],
  });

  it('aceita os campos válidos e devolve tudo como texto, com o opcional ausente vazio', () => {
    expect(
      parseIntentionArguments(
        rows,
        JSON.stringify({ nome: ' Maria ', quantidade: 3, urgente: true }),
      ),
    ).toEqual({
      ok: true,
      fields: { nome: 'Maria', quantidade: '3', urgente: 'true', dia: '', quando: '', site: '' },
    });
  });

  it('ignora campo que a intenção não tem', () => {
    const parsed = parseIntentionArguments(rows, JSON.stringify({ nome: 'Ana', intruso: 'x' }));
    expect(parsed.ok && parsed.fields).not.toHaveProperty('intruso');
  });

  describe('marcação de chamada de ferramenta dentro do valor', () => {
    // Incidente do staging: o modelo juntou duas chamadas e a segunda (com as tags próprias do
    // formato dele) foi parar dentro do texto de um campo. O JSON era válido, mas só a primeira
    // ferramenta rodava e o registro saía com lixo.
    const leaked =
      'Hoje em média 2100</nome>\n<parameter name="quantidade">3</parameter>\n</invoke>\n' +
      '<invoke name="transferir_para_atendente_45812b">\n<parameter name="motivo">fora da área';

    it('recusa o valor e manda o modelo chamar cada ferramenta separadamente', () => {
      const parsed = parseIntentionArguments(rows, JSON.stringify({ nome: leaked }));
      expect(parsed).toEqual({
        ok: false,
        message: expect.stringContaining('Chame cada ferramenta separadamente'),
      });
      expect(!parsed.ok && parsed.message).toContain('nome');
    });

    it.each([
      ['abertura de invoke', 'ok <invoke name="x">'],
      ['fechamento de invoke', 'ok </invoke>'],
      ['parameter', 'ok <parameter name="y">1</parameter>'],
      ['function_calls', '<function_calls>ok'],
      ['function_results', 'ok</function_results>'],
      ['com prefixo de namespace', 'ok <' + 'antml' + ':invoke name="x">'],
      ['tag com o nome de um campo da intenção', 'ok</nome>'],
      ['maiúsculas', 'ok <INVOKE name="x">'],
    ])('recusa %s', (_caso, value) => {
      expect(parseIntentionArguments(rows, JSON.stringify({ nome: value }))).toMatchObject({
        ok: false,
      });
    });

    it('vale para campo opcional também', () => {
      expect(
        parseIntentionArguments(rows, JSON.stringify({ nome: 'Ana', site: leaked })),
      ).toMatchObject({ ok: false, message: expect.stringContaining('site') });
    });

    it.each([
      'Preço menor que R$ 100 (a < b)',
      'Gostei <3',
      'Ana <ana@exemplo.com>',
      'Use <b>negrito</b> no texto',
      'Falar sobre invocar o parâmetro',
    ])('texto comum com sinal de menor não é recusado: %s', (value) => {
      expect(parseIntentionArguments(rows, JSON.stringify({ nome: value }))).toMatchObject({
        ok: true,
      });
    });
  });

  it('campo obrigatório ausente ou vazio volta ao modelo dizendo qual corrigir', () => {
    for (const raw of ['{}', '', JSON.stringify({ nome: '   ' }), JSON.stringify({ nome: null })]) {
      expect(parseIntentionArguments(rows, raw)).toEqual({
        ok: false,
        message: 'Corrija estes campos e chame a ferramenta de novo: nome (obrigatório).',
      });
    }
  });

  it.each([
    ['quantidade', 'três'],
    ['urgente', 'sim'],
    ['dia', '31/12/2026'],
    ['dia', '2026-13-45'],
    ['quando', 'amanhã'],
    ['site', 'ftp://exemplo.com'],
    ['site', 'não é url'],
  ])('valor inválido em %s (%j)', (jsonName, value) => {
    const parsed = parseIntentionArguments(
      rows,
      JSON.stringify({ nome: 'Ana', [jsonName]: value }),
    );
    expect(parsed).toMatchObject({ ok: false, message: expect.stringContaining(jsonName) });
  });

  it('aceita data, data e hora e endereço http', () => {
    const parsed = parseIntentionArguments(
      rows,
      JSON.stringify({
        nome: 'Ana',
        dia: '2026-12-31',
        quando: '2026-12-31T14:30:00',
        site: 'https://exemplo.com/a?b=1',
      }),
    );
    expect(parsed).toMatchObject({ ok: true });
  });

  it.each(['não é json', '[1,2]', '"texto"', 'null'])(
    'argumentos que não são objeto: %s',
    (raw) => {
      expect(parseIntentionArguments(rows, raw)).toMatchObject({ ok: false });
    },
  );
});
