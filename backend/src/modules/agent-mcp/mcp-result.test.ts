import { describe, expect, it } from 'vitest';
import { MCP_RESULT_MAX_CHARS, mcpResultToText } from './mcp-result';

describe('mcpResultToText', () => {
  it('une os blocos de texto', () => {
    expect(
      mcpResultToText({
        content: [
          { type: 'text', text: 'linha 1' },
          { type: 'text', text: 'linha 2' },
        ],
      }),
    ).toBe('linha 1\nlinha 2');
  });

  it('sem texto, devolve o conteúdo estruturado em JSON', () => {
    expect(mcpResultToText({ content: [], structuredContent: { total: 3 } })).toBe('{"total":3}');
  });

  it('o texto tem prioridade sobre o conteúdo estruturado', () => {
    expect(
      mcpResultToText({
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { total: 3 },
      }),
    ).toBe('ok');
  });

  it('imagem sozinha vira aviso de conteúdo omitido', () => {
    const text = mcpResultToText({
      content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }],
    });

    expect(text).toContain('1 conteúdo(s) que não são texto foram omitidos');
    expect(text).not.toContain('AAAA');
  });

  it('texto com imagem mantém o texto e avisa da omissão', () => {
    const text = mcpResultToText({
      content: [
        { type: 'text', text: 'resumo' },
        { type: 'image', data: 'AAAA', mimeType: 'image/png' },
      ],
    });

    expect(text.startsWith('resumo\n')).toBe(true);
    expect(text).toContain('omitidos');
  });

  it('corta no limite e avisa', () => {
    const text = mcpResultToText({
      content: [{ type: 'text', text: 'x'.repeat(MCP_RESULT_MAX_CHARS + 50) }],
    });

    expect(text).toContain('[resposta cortada');
    expect(text.length).toBeLessThan(MCP_RESULT_MAX_CHARS + 100);
  });

  it('resposta vazia vira um aviso, não texto vazio', () => {
    expect(mcpResultToText({ content: [] })).toBe('A ferramenta respondeu sem conteúdo.');
    expect(mcpResultToText({})).toBe('A ferramenta respondeu sem conteúdo.');
  });
});
