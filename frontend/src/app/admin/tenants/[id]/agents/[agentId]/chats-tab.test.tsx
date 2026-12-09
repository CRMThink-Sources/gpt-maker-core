import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '@/lib/platform-session';
import { ChatsTab } from './chats-tab';

const api = vi.fn();
const stableApi = (...args: unknown[]) => api(...args);
vi.mock('../../../../admin-provider', () => ({ useAdmin: () => ({ api: stableApi }) }));

beforeEach(() => {
  api.mockReset();
});
afterEach(cleanup);

const dialogs = {
  supported: true,
  retentionDays: 90,
  nextCursor: null,
  items: [
    {
      dialogId: 'chat1',
      contactName: 'Maria',
      lastMessageAt: '2026-12-01T10:00:00Z',
      messageCount: 2,
    },
  ],
};
const messages = {
  dialogId: 'chat1',
  contactName: 'Maria',
  nextCursor: null,
  items: [
    {
      id: 'm1',
      role: 'CUSTOMER',
      content: 'Oi',
      createdAt: '2026-12-01T10:00:00Z',
      hasTrace: false,
    },
    { id: 'm2', role: 'AGENT', content: 'Olá!', createdAt: '2026-12-01T10:00:05Z', hasTrace: true },
  ],
};

describe('aba Conversas do backoffice', () => {
  it('avisa da auditoria e lista as conversas com o nome do contato', async () => {
    api.mockResolvedValue(dialogs);
    render(<ChatsTab tenantId="t1" agentId="a1" />);
    expect(await screen.findByText('Maria')).toBeTruthy();
    expect(screen.getByText(/fica registrada na auditoria/)).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/admin/tenants/t1/agents/a1/chats');
  });

  it('abre a conversa e o rastro da resposta', async () => {
    api.mockResolvedValueOnce(dialogs);
    api.mockResolvedValueOnce(messages);
    api.mockResolvedValueOnce({
      messageId: 'm2',
      recorded: true,
      knowledge: [],
      usage: {
        model: 'openai/modelo',
        promptTokens: 4651,
        completionTokens: 150,
        embeddingTokens: 9,
        estimatedCostUsd: 0.00054,
        reportedCostUsd: null,
      },
      prompt: {
        system: 'Você é Ana.',
        truncated: false,
        model: 'openai/modelo',
        maxTokens: 500,
        historyMessages: 1,
        tools: [],
      },
      tools: [
        {
          kind: 'api',
          name: 'consultar',
          outcome: 'ok',
          durationMs: 3,
          args: '{}',
          output: 'retorno bruto',
          detail: null,
          truncated: false,
        },
      ],
    });
    render(<ChatsTab tenantId="t1" agentId="a1" />);
    fireEvent.click(await screen.findByText('Maria'));
    expect(await screen.findByText('Olá!')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ver o que o atendente usou' }));
    expect(await screen.findByText('retorno bruto')).toBeTruthy();
    // No backoffice o rastro traz o bloco do prompt enviado (recolhido).
    expect(screen.getByText('Prompt enviado')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Consumo' })).toBeTruthy();
    expect(api).toHaveBeenLastCalledWith(
      '/admin/tenants/t1/agents/a1/chats/chat1/messages/m2/trace',
    );
  });

  it('mostra a mensagem do servidor quando a auditoria falha (503) e nenhum conteúdo', async () => {
    api.mockRejectedValue(
      new ApiRequestError(
        503,
        'AUDIT_UNAVAILABLE',
        'Não foi possível registrar o acesso na auditoria.',
      ),
    );
    render(<ChatsTab tenantId="t1" agentId="a1" />);
    expect((await screen.findByRole('alert', { name: '' })).textContent).toBeTruthy();
    expect(await screen.findByText(/Não foi possível registrar o acesso/)).toBeTruthy();
    expect(screen.queryByText('Maria')).toBeNull();
  });

  it('agente do GPTMaker: explica que as conversas ficam lá', async () => {
    api.mockResolvedValue({ ...dialogs, supported: false, items: [] });
    render(<ChatsTab tenantId="t1" agentId="a1" />);
    expect(await screen.findByText(/motor do GPTMaker/)).toBeTruthy();
  });

  it('mostra o botão em toda resposta e explica quando o rastro não foi gravado', async () => {
    api.mockResolvedValueOnce(dialogs);
    api.mockResolvedValueOnce({
      ...messages,
      items: [{ ...messages.items[1]!, hasTrace: false }],
    });
    api.mockResolvedValueOnce({ messageId: 'm2', recorded: false, knowledge: [], tools: [] });
    render(<ChatsTab tenantId="t1" agentId="a1" />);
    fireEvent.click(await screen.findByText('Maria'));
    fireEvent.click(await screen.findByRole('button', { name: 'Ver o que o atendente usou' }));
    expect(await screen.findByText(/não foram gravados/)).toBeTruthy();
  });
});
