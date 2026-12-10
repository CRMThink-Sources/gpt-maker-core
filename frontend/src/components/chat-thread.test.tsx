import type { ChatFailureView, ChatMessageView } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatThread, type ChatThreadLabels } from './chat-thread';

const labels: ChatThreadLabels = {
  agent: 'Atendente',
  customer: 'Cliente',
  viewTrace: 'Ver o que o atendente usou',
  loadOlder: 'Carregar anteriores',
  loading: 'Carregando…',
  failureTitle: 'Falha ao responder',
  failureCategories: {
    RESPONSE: 'Sem resposta do atendente.',
    PROVIDER: 'Modelo fora do ar.',
    CONFIGURATION: 'Atendente sem configuração.',
  },
  failureHandedOff: 'Encaminhada a uma pessoa.',
  failureDetails: 'Ver detalhes',
};

const msg = (id: string, role: 'CUSTOMER' | 'AGENT', createdAt: string): ChatMessageView => ({
  id,
  role,
  content: `texto ${id}`,
  hasTrace: role === 'AGENT',
  createdAt,
});

const messages = [
  msg('a', 'CUSTOMER', '2026-12-08T12:00:00.000Z'),
  msg('b', 'CUSTOMER', '2026-12-08T12:10:00.000Z'),
];

const failure = (over: Partial<ChatFailureView> = {}): ChatFailureView => ({
  id: 'f1',
  createdAt: '2026-12-08T12:05:00.000Z',
  category: 'RESPONSE',
  handedOff: true,
  ...over,
});

const open = (failures: ChatFailureView[], onViewFailure?: (f: ChatFailureView) => void) =>
  render(
    <ChatThread
      title="Conversa"
      messages={messages}
      labels={labels}
      hasOlder={false}
      loadingOlder={false}
      onOlder={vi.fn()}
      failures={failures}
      onViewTrace={vi.fn()}
      onViewFailure={onViewFailure}
      formatTime={(iso) => iso.slice(11, 16)}
      formatDay={(iso) => iso.slice(0, 10)}
    />,
  );

describe('falhas de resposta na conversa', () => {
  afterEach(cleanup);

  it('aparece entre as mensagens, com a categoria e a transferência', () => {
    open([failure()]);

    const notes = screen.getAllByRole('note');
    expect(notes).toHaveLength(1);
    expect(notes[0]!.textContent).toContain('Sem resposta do atendente.');
    expect(notes[0]!.textContent).toContain('Encaminhada a uma pessoa.');
    const order = document.body.textContent ?? '';
    expect(order.indexOf('texto a')).toBeLessThan(order.indexOf('Falha ao responder'));
    expect(order.indexOf('Falha ao responder')).toBeLessThan(order.indexOf('texto b'));
  });

  it('sem transferência, não diz que houve', () => {
    open([failure({ handedOff: false })]);

    expect(screen.queryByText('Encaminhada a uma pessoa.')).toBeNull();
  });

  it('portal: sem detalhe, não há botão de detalhes', () => {
    open([failure()], vi.fn());

    expect(screen.queryByRole('button', { name: 'Ver detalhes' })).toBeNull();
  });

  it('backoffice: com detalhe, o botão abre a falha', () => {
    const onViewFailure = vi.fn();
    const withDetail = failure({
      detail: { reason: 'EMPTY_RESPONSE', attempts: 2, rounds: [], tools: [] },
    });
    open([withDetail], onViewFailure);

    fireEvent.click(screen.getByRole('button', { name: 'Ver detalhes' }));

    expect(onViewFailure).toHaveBeenCalledWith(withDetail);
  });

  it('sem falhas, nada é desenhado', () => {
    open([]);

    expect(screen.queryByRole('note')).toBeNull();
  });
});
