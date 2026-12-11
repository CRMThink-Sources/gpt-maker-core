import { describe, expect, it } from 'vitest';
import type { StoredTraceKnowledge, StoredTraceTool } from '../engine';
import { noTrace, traceView, trainingName } from './chat-views';
import type { TrainingLabel } from './chats.repository';

const label = (over: Partial<TrainingLabel> = {}): TrainingLabel => ({
  type: 'TEXT',
  documentName: null,
  url: null,
  content: null,
  ...over,
});

describe('nome do treinamento na janela do rastro', () => {
  it('documento: o nome do arquivo', () => {
    expect(trainingName(label({ type: 'DOCUMENT', documentName: 'catalogo-2026.pdf' }))).toBe(
      'catalogo-2026.pdf',
    );
  });

  it.each([
    ['WEBSITE', 'https://user:senha@loja.com.br/politica?token=abc', 'loja.com.br'],
    ['VIDEO', 'https://www.youtube.com/watch?v=x', 'www.youtube.com'],
  ] as const)('%s: só o domínio, nunca a URL inteira', (type, url, expected) => {
    const name = trainingName(label({ type, url }));

    expect(name).toBe(expected);
    expect(name).not.toMatch(/senha|token/);
  });

  it('texto: o início, sem quebras de linha, cortado com reticências', () => {
    const name = trainingName(label({ content: `Horário de atendimento\n${'x'.repeat(200)}` }));

    expect(name.startsWith('Horário de atendimento x')).toBe(true);
    expect(name.endsWith('…')).toBe(true);
    expect(name.length).toBeLessThanOrEqual(61);
  });

  it('texto curto aparece inteiro', () => {
    expect(trainingName(label({ content: 'Aceitamos pix' }))).toBe('Aceitamos pix');
  });

  it('sem nada para mostrar: um título padrão', () => {
    expect(trainingName(label({ content: '   ' }))).toBe('Treinamento sem título');
    expect(trainingName(label({ type: 'WEBSITE', url: null }))).toBe('Treinamento sem título');
  });

  it('URL ilegível: o início do texto, não um erro', () => {
    expect(trainingName(label({ type: 'WEBSITE', url: 'isto não é url' }))).toBe('isto não é url');
  });
});

describe('montagem do rastro', () => {
  const knowledge: StoredTraceKnowledge[] = [
    { trainingId: 't-1', distance: 0.12, content: 'Horário: 9h às 18h', truncated: false },
    { trainingId: 't-2', distance: 0.4, content: 'Texto apagado depois', truncated: true },
  ];
  const tools: StoredTraceTool[] = [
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
  ];

  it('resolve o nome do treinamento e marca como removido o que já não existe', () => {
    const view = traceView(
      'm-1',
      { knowledge, tools, lookup: null },
      new Map([['t-1', label({ content: 'Horário de atendimento' })]]),
    );

    expect(view.recorded).toBe(true);
    expect(view.knowledge[0]).toMatchObject({
      trainingId: 't-1',
      trainingName: 'Horário de atendimento',
      removed: false,
      distance: 0.12,
    });
    // O trecho gravado continua visível mesmo com o treinamento apagado.
    expect(view.knowledge[1]).toMatchObject({
      trainingId: 't-2',
      trainingName: null,
      removed: true,
      content: 'Texto apagado depois',
      truncated: true,
    });
  });

  it('mantém as ferramentas como foram gravadas, na ordem', () => {
    const view = traceView('m-1', { knowledge: [], tools, lookup: null }, new Map());

    expect(view.tools).toEqual(tools);
  });

  it('rastro vazio gravado é diferente de rastro ausente', () => {
    const empty = traceView('m-1', { knowledge: [], tools: [], lookup: null }, new Map());

    expect(empty).toMatchObject({ recorded: true, knowledge: [], tools: [] });
    expect(noTrace('m-2')).toEqual({
      messageId: 'm-2',
      recorded: false,
      knowledge: [],
      tools: [],
      lookup: null,
    });
  });

  it('leva o resultado da busca para a tela, com o motivo de vazio', () => {
    const lookup = { limit: 0.6, nearest: 0.68, empty: 'ABOVE_LIMIT' as const };

    expect(traceView('m-1', { knowledge: [], tools: [], lookup }, new Map()).lookup).toEqual(
      lookup,
    );
  });
});
