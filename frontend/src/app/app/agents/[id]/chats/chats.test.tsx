import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '@/lib/platform-session';
import ChatPage from './[dialogId]/page';
import AgentChatsPage from './page';

const api = vi.fn();
const stableApi = (...a: unknown[]) => api(...a);
vi.mock('../../../session-provider', () => ({
  useAppSession: () => ({ session: { canManage: true }, api: stableApi }),
}));
vi.mock('../agent-context', () => ({
  useAgent: () => ({ agent: { id: 'ag1', name: 'Ana', status: 'ACTIVE' } }),
}));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'ag1', dialogId: 'chat1' }) }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

beforeEach(() => {
  api.mockReset();
});
afterEach(cleanup);

const page = (over: object) => ({
  supported: true,
  retentionDays: 90,
  items: [],
  nextCursor: null,
  ...over,
});

describe('lista de conversas', () => {
  it('mostra o nome do contato, ou só o identificador, e o aviso de retenção', async () => {
    api.mockResolvedValue(
      page({
        items: [
          {
            dialogId: 'chat1',
            contactName: 'Maria',
            lastMessageAt: '2026-12-01T10:00:00Z',
            messageCount: 4,
          },
          {
            dialogId: 'chat2',
            contactName: null,
            lastMessageAt: '2026-12-01T09:00:00Z',
            messageCount: 1,
          },
        ],
      }),
    );
    render(<AgentChatsPage />);
    expect(await screen.findByText('Maria')).toBeTruthy();
    expect(screen.getByText('chat2')).toBeTruthy();
    expect(screen.getByText(/guardadas por 90 dias/)).toBeTruthy();
    expect(screen.getByText(/4 mensagens/)).toBeTruthy();
  });

  it('avisa que o agente do GPTMaker guarda as conversas lá', async () => {
    api.mockResolvedValue(page({ supported: false }));
    render(<AgentChatsPage />);
    expect(await screen.findByText(/ficam no GPTMaker/)).toBeTruthy();
  });

  it('mostra o estado vazio', async () => {
    api.mockResolvedValue(page({}));
    render(<AgentChatsPage />);
    expect(await screen.findByText('Nenhuma conversa ainda')).toBeTruthy();
  });

  it('carrega mais com o cursor devolvido', async () => {
    api.mockResolvedValueOnce(
      page({
        items: [
          {
            dialogId: 'a',
            contactName: null,
            lastMessageAt: '2026-12-01T10:00:00Z',
            messageCount: 1,
          },
        ],
        nextCursor: 'cur',
      }),
    );
    api.mockResolvedValueOnce(
      page({
        items: [
          {
            dialogId: 'b',
            contactName: null,
            lastMessageAt: '2026-11-01T10:00:00Z',
            messageCount: 1,
          },
        ],
      }),
    );
    render(<AgentChatsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Carregar mais' }));
    expect(await screen.findByText('b')).toBeTruthy();
    expect(api).toHaveBeenLastCalledWith('/app/agents/ag1/chats?cursor=cur');
  });

  it('mostra erro quando a lista falha', async () => {
    const err = new ApiRequestError(404, 'AGENT_NOT_FOUND', 'x');
    api.mockImplementation(() => new Promise((_, reject) => setTimeout(() => reject(err), 0)));
    render(<AgentChatsPage />);
    expect((await screen.findByRole('alert')).textContent).toContain('Atendente não encontrado');
  });
});

describe('conversa e rastro da resposta', () => {
  const messages = {
    dialogId: 'chat1',
    contactName: 'Maria',
    nextCursor: null,
    items: [
      {
        id: 'm1',
        role: 'CUSTOMER',
        content: 'Qual o horário?',
        createdAt: '2026-12-01T10:00:00Z',
        hasTrace: false,
      },
      {
        id: 'm2',
        role: 'AGENT',
        content: 'Das 9h às 18h.',
        createdAt: '2026-12-01T10:00:05Z',
        hasTrace: true,
      },
    ],
  };

  const renderChat = () => render(<ChatPage />);

  it('mostra as mensagens e o botão do rastro só nas respostas do agente', async () => {
    api.mockResolvedValue(messages);
    renderChat();
    expect(await screen.findByText('Das 9h às 18h.')).toBeTruthy();
    expect(screen.getByText('Qual o horário?')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Ver o que o atendente usou' })).toHaveLength(1);
  });

  it('abre a janela com o treinamento e a ação da resposta', async () => {
    // Depois das duas respostas, o painel de análise lê o estado dele (indisponível aqui).
    api.mockResolvedValue({ available: false, credits: 5, items: [] });
    api.mockResolvedValueOnce(messages);
    api.mockResolvedValueOnce({
      messageId: 'm2',
      recorded: true,
      knowledge: [
        {
          trainingId: 't1',
          trainingName: 'Horário',
          removed: false,
          distance: 0.1,
          content: 'Das 9h',
          truncated: false,
        },
      ],
      tools: [
        {
          kind: 'api',
          name: 'consultar',
          outcome: 'ok',
          durationMs: 10,
          args: '{"a":1}',
          output: 'retorno bruto',
          detail: null,
          truncated: false,
        },
      ],
    });
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: 'Ver o que o atendente usou' }));
    expect(await screen.findByText('Horário')).toBeTruthy();
    expect(screen.getByText('retorno bruto')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/app/agents/ag1/chats/chat1/messages/m2/trace');
    expect(api).toHaveBeenCalledWith('/app/agents/ag1/chats/chat1/messages/m2/analysis');
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByText('retorno bruto')).toBeNull());
  });

  it('mostra a mensagem de rastro não gravado', async () => {
    api.mockResolvedValueOnce(messages);
    api.mockResolvedValueOnce({ messageId: 'm2', recorded: false, knowledge: [], tools: [] });
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: 'Ver o que o atendente usou' }));
    expect(await screen.findByText(/não foram gravados/)).toBeTruthy();
  });
});
