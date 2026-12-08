import type { AdminResponseTraceView, ResponseTraceView } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_TRACE_LABELS, ResponseTraceModal, type TraceState } from './response-trace-modal';

afterEach(cleanup);

const open = (state: TraceState, onClose = vi.fn()) =>
  render(<ResponseTraceModal labels={ADMIN_TRACE_LABELS} state={state} onClose={onClose} />);

const ready = (over: Partial<ResponseTraceView>): TraceState => ({
  status: 'ready',
  trace: { messageId: 'm1', recorded: true, knowledge: [], tools: [], ...over },
});

describe('ResponseTraceModal', () => {
  it('mostra o carregamento e o erro', () => {
    open({ status: 'loading' });
    expect(screen.getByText('Carregando…')).toBeTruthy();
    cleanup();
    open({ status: 'error', message: 'Falhou feio' });
    expect(screen.getByRole('alert').textContent).toContain('Falhou feio');
  });

  it('explica que o rastro não foi gravado, sem dizer que nada foi usado', () => {
    open(ready({ recorded: false }));
    expect(screen.getByText(/não foram gravados/)).toBeTruthy();
    expect(screen.queryByText(/não usou treinamentos/)).toBeNull();
  });

  it('diz que a resposta não usou treinamento nem ação', () => {
    open(ready({}));
    expect(
      screen.getByText('Esta resposta não usou treinamentos nem executou ações.'),
    ).toBeTruthy();
  });

  it('lista treinamentos com nome, proximidade e trecho; marca removido e cortado', () => {
    open(
      ready({
        knowledge: [
          {
            trainingId: 't1',
            trainingName: 'Horário',
            removed: false,
            distance: 0.12,
            content: 'Das 9h às 18h',
            truncated: false,
          },
          {
            trainingId: 't2',
            trainingName: null,
            removed: true,
            distance: 0.3,
            content: 'Trecho antigo',
            truncated: true,
          },
        ],
      }),
    );
    expect(screen.getByText('Horário')).toBeTruthy();
    expect(screen.getByText('Proximidade 88%')).toBeTruthy();
    expect(screen.getByText('Das 9h às 18h')).toBeTruthy();
    expect(screen.getByText('Treinamento removido')).toBeTruthy();
    expect(screen.getByText('Trecho antigo')).toBeTruthy();
    expect(screen.getByText(/só o início foi guardado/)).toBeTruthy();
  });

  it('mostra a ação com origem, resultado, argumentos e retorno bruto', () => {
    open(
      ready({
        tools: [
          {
            kind: 'api',
            name: 'consultar_pedido',
            outcome: 'ok',
            durationMs: 1057,
            args: '{"pedido":42}',
            output: 'Pedido enviado.',
            detail: '{"status":"enviado"}',
            truncated: false,
          },
          {
            kind: 'unknown',
            name: null,
            outcome: 'not_found',
            durationMs: 1,
            args: '{}',
            output: 'Ferramenta não existe.',
            detail: null,
            truncated: false,
          },
        ],
      }),
    );
    const first = screen.getByText('consultar_pedido').closest('li')!;
    expect(within(first).getByText('API do cliente')).toBeTruthy();
    expect(within(first).getByText('Sucesso')).toBeTruthy();
    expect(within(first).getByText('1057 ms')).toBeTruthy();
    expect(first.textContent).toContain('"pedido": 42');
    expect(within(first).getByText('Pedido enviado.')).toBeTruthy();
    expect(first.textContent).toContain('"status": "enviado"');
    expect(screen.getByText('Ferramenta inexistente')).toBeTruthy();
  });

  it('fecha pelo botão de fechar', () => {
    const onClose = vi.fn();
    open(ready({}), onClose);
    fireEvent.click(screen.getByRole('button', { name: /fechar|close/i }));
    expect(onClose).toHaveBeenCalled();
  });

  describe('prompt enviado (só backoffice)', () => {
    const prompt = {
      system: 'Você é Ana, atendente.',
      truncated: false,
      model: 'openai/modelo',
      maxTokens: 500,
      historyMessages: 3,
      tools: ['registrar_duvida_cea7cc'],
    };
    const adminReady = (over: Record<string, unknown>): TraceState => ({
      status: 'ready',
      trace: {
        messageId: 'm1',
        recorded: true,
        knowledge: [],
        tools: [],
        prompt,
        ...over,
      } as AdminResponseTraceView,
    });
    const openAdmin = (state: TraceState) =>
      render(
        <ResponseTraceModal
          labels={ADMIN_TRACE_LABELS}
          state={state}
          onClose={vi.fn()}
          showPrompt
        />,
      );
    const details = () => document.querySelector('details') as HTMLDetailsElement;

    it('mostra o bloco recolhido e, ao abrir, o prompt com modelo, limite, histórico e ferramentas', () => {
      openAdmin(adminReady({}));

      expect(screen.getByText('Prompt enviado')).toBeTruthy();
      expect(details().open).toBe(false);
      fireEvent.click(screen.getByText('Prompt enviado'));
      expect(details().open).toBe(true);
      expect(screen.getByText('Você é Ana, atendente.')).toBeTruthy();
      expect(screen.getByText('openai/modelo')).toBeTruthy();
      expect(screen.getByText('500')).toBeTruthy();
      expect(screen.getByText('registrar_duvida_cea7cc')).toBeTruthy();
    });

    it('mostra o bloco mesmo quando a resposta não usou treinamento nem ação', () => {
      openAdmin(adminReady({}));
      expect(screen.getByText('Prompt enviado')).toBeTruthy();
      expect(screen.queryByText(/não usou treinamentos/)).toBeNull();
    });

    it('avisa quando o prompt foi cortado', () => {
      openAdmin(adminReady({ prompt: { ...prompt, truncated: true } }));
      expect(screen.getByText(/Conteúdo cortado/)).toBeTruthy();
    });

    it('sem prompt gravado, explica em vez de mostrar vazio', () => {
      openAdmin(adminReady({ prompt: null }));
      expect(screen.getByText(/O prompt desta resposta não foi gravado/)).toBeTruthy();
      expect(screen.queryByText('Prompt de sistema')).toBeNull();
    });

    it('sem showPrompt (portal) não mostra o bloco nem se o campo vier na resposta', () => {
      open(adminReady({}));
      expect(screen.queryByText('Prompt enviado')).toBeNull();
      expect(screen.queryByText('Você é Ana, atendente.')).toBeNull();
    });

    it('rastro do portal (sem o campo prompt) não mostra o bloco', () => {
      open(ready({ tools: [] }));
      expect(screen.queryByText('Prompt enviado')).toBeNull();
    });
  });
});
