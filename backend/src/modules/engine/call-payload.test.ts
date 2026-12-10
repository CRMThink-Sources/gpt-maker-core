import { describe, expect, it } from 'vitest';
import { MAX_FIELD_CHARS, newRecorder, pack, serialize, unpack } from './call-payload';

const request = (messages: unknown[]) =>
  ({
    model: 'anthropic/claude-haiku-4.5',
    messages,
    tools: [{ type: 'function', function: { name: 'consultar_cliente', parameters: {} } }],
    maxTokens: 2000,
  }) as never;

const completion = (over: object = {}) =>
  ({
    content: 'Olá!',
    toolCalls: [],
    finishReason: 'stop',
    usage: { promptTokens: 10, completionTokens: 2, reportedCostUsd: null },
    ...over,
  }) as never;

describe('embalagem do conteúdo', () => {
  it('JSON → gzip → base64 volta igual', () => {
    const json = JSON.stringify({ a: 'texto '.repeat(500), b: [1, 2, 3] });

    const packed = pack(json);

    expect(unpack(packed)).toEqual(JSON.parse(json));
    expect(packed.length).toBeLessThan(json.length / 4);
  });

  it('conteúdo ilegível vira nulo em vez de quebrar', () => {
    expect(unpack('isto-nao-e-gzip')).toBeNull();
  });
});

describe('serialize', () => {
  it('troca imagem por marcador com o tamanho, sem o base64', () => {
    const url = `data:image/png;base64,${'A'.repeat(100)}`;

    const { json } = serialize({
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'olha isto' },
            { type: 'image_url', image_url: { url } },
          ],
        },
      ],
    });

    expect(json).not.toContain('AAAA');
    expect(JSON.parse(json).messages[0].content[1]).toEqual({
      type: 'image',
      omitted: true,
      bytes: url.length,
    });
    expect(json).toContain('olha isto');
  });

  it('corta o texto acima do teto e avisa; abaixo do teto não mexe', () => {
    const big = 'x'.repeat(MAX_FIELD_CHARS + 50);

    const cut = serialize({ system: big });
    const kept = serialize({ system: 'curto' });

    expect(cut.truncated).toBe(true);
    expect(cut.json.length).toBeLessThan(big.length);
    expect(cut.json).toContain('cortado: 50 caracteres');
    expect(kept).toEqual({ json: JSON.stringify({ system: 'curto' }), truncated: false });
  });
});

describe('captura das chamadas', () => {
  it('congela a request no momento da chamada, mesmo que a lista mude depois', () => {
    const recorder = newRecorder();
    const messages: unknown[] = [{ role: 'user', content: 'primeira' }];

    const first = recorder.open(request(messages));
    first.done(completion({ finishReason: 'tool_calls' }));
    messages.push({ role: 'tool', content: 'resultado' });
    const second = recorder.open(request(messages));
    second.done(completion());

    expect(recorder.calls.map((c) => c.index)).toEqual([0, 1]);
    expect(JSON.parse(recorder.calls[0]!.request).messages).toHaveLength(1);
    expect(JSON.parse(recorder.calls[1]!.request).messages).toHaveLength(2);
    expect(JSON.parse(recorder.calls[0]!.response!)).toMatchObject({
      content: 'Olá!',
      finishReason: 'tool_calls',
    });
  });

  it('guarda as chamadas de ferramenta pedidas, com os argumentos', () => {
    const recorder = newRecorder();
    recorder.open(request([])).done(
      completion({
        content: null,
        toolCalls: [
          {
            id: 't1',
            type: 'function',
            function: { name: 'consultar_cliente', arguments: '{"telefone":"1"}' },
          },
        ],
      }),
    );

    expect(JSON.parse(recorder.calls[0]!.response!).toolCalls[0].function).toEqual({
      name: 'consultar_cliente',
      arguments: '{"telefone":"1"}',
    });
  });

  it('chamada que falhou guarda só o tipo do erro e fica sem response', () => {
    const recorder = newRecorder();

    recorder.open(request([])).failed('TIMEOUT');

    expect(recorder.calls[0]).toMatchObject({ errorKind: 'TIMEOUT', response: null });
  });

  it('o corte da request marca a captura como truncada', () => {
    const recorder = newRecorder();

    recorder.open(request([{ role: 'system', content: 'y'.repeat(MAX_FIELD_CHARS + 1) }]));

    expect(recorder.calls[0]!.truncated).toBe(true);
  });
});
