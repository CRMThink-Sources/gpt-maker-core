import type { ChatFailureDetail } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FailureDetailModal } from './failure-detail-modal';

afterEach(cleanup);

const detail: ChatFailureDetail = {
  reason: 'EMPTY_RESPONSE',
  attempts: 2,
  rounds: [
    {
      step: 'first',
      finishReason: 'error',
      promptTokens: 0,
      completionTokens: 0,
      durationMs: 900,
      toolCalls: 0,
      callIndex: 0,
    },
  ],
  tools: [{ kind: 'crm', name: 'consultar_cliente', outcome: 'ok', durationMs: 12 }],
};

describe('detalhe da falha', () => {
  it('mostra motivo, tentativas, transferência e ferramentas', () => {
    render(<FailureDetailModal detail={detail} handedOff onClose={vi.fn()} />);

    expect(screen.getByText(/O modelo respondeu vazio/)).toBeTruthy();
    expect(screen.getByText('consultar_cliente')).toBeTruthy();
    expect(screen.getByText('Sim')).toBeTruthy();
  });

  it('clicar na chamada abre o conteúdo dela', async () => {
    const loadCall = vi.fn().mockResolvedValue({
      expired: false,
      truncated: false,
      errorKind: 'TIMEOUT',
      request: { model: 'modelo-y' },
      response: null,
    });
    render(
      <FailureDetailModal
        detail={detail}
        handedOff={false}
        onClose={vi.fn()}
        loadCall={loadCall}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Ver request e response: 1/ }));

    expect(await screen.findByText(/"model": "modelo-y"/)).toBeTruthy();
    expect(loadCall).toHaveBeenCalledWith(0);
  });
});
