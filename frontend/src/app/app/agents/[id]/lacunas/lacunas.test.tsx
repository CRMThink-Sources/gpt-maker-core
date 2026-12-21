import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AgentGapsPage from './page';

const api = vi.fn();
const stableApi = (...a: unknown[]) => api(...a);
let canManage = true;
vi.mock('../../../session-provider', () => ({
  useAppSession: () => ({ session: { canManage }, api: stableApi }),
}));
vi.mock('../agent-context', () => ({
  useAgent: () => ({ agent: { id: 'ag1', name: 'Ana', status: 'ACTIVE', engine: 'internal' } }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('../trainings/add-training-modal', () => ({
  AddTrainingModal: ({
    context,
    onCreated,
    onClose,
  }: {
    context?: { question: string };
    onCreated: (t: { id: string }) => void;
    onClose: () => void;
  }) => (
    <div role="dialog">
      <p>{context?.question}</p>
      <button onClick={() => onCreated({ id: 'tr1' })}>salvar treinamento</button>
      <button onClick={onClose}>fechar</button>
    </div>
  ),
}));

const gap = (over: object = {}) => ({
  id: 'g1',
  question: 'Vocês entregam em Manaus?',
  reason: 'SEM_CONTEUDO',
  state: 'PENDENTE',
  dialogId: 'chat1',
  dialogAvailable: true,
  lastSeenAt: '2026-12-20T10:00:00Z',
  createdAt: '2026-12-20T10:00:00Z',
  resolvedAt: null,
  trainingId: null,
  ...over,
});
const list = (over: object = {}) => ({
  recording: 'ACTIVE',
  retentionDays: 90,
  items: [gap()],
  nextCursor: null,
  pendingCount: 1,
  searchCapped: false,
  ...over,
});

beforeEach(() => {
  api.mockReset();
  canManage = true;
});
afterEach(cleanup);

describe('aba Lacunas', () => {
  it('lista a pergunta com o motivo, a retenção e o contador', async () => {
    api.mockResolvedValue(list());
    render(<AgentGapsPage />);

    expect(await screen.findByText('Vocês entregam em Manaus?')).toBeTruthy();
    expect(screen.getByText('Sem conteúdo na base')).toBeTruthy();
    expect(screen.getByText(/guardadas por 90 dias/)).toBeTruthy();
    expect(screen.getByText('1 pendente')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/app/agents/ag1/lacunas?state=PENDENTE');
  });

  it('mostra o estado vazio', async () => {
    api.mockResolvedValue(list({ items: [], pendingCount: 0 }));
    render(<AgentGapsPage />);

    expect(await screen.findByText('Nenhuma lacuna por aqui')).toBeTruthy();
  });

  it.each([
    ['MODEL_WITHOUT_TOOLS', /não usa ferramentas/],
    ['DISABLED', /ainda não está ativo/],
  ])('avisa quando o registro está %s', async (recording, text) => {
    api.mockResolvedValue(list({ recording }));
    render(<AgentGapsPage />);

    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('não mostra aviso com o registro ativo', async () => {
    api.mockResolvedValue(list());
    render(<AgentGapsPage />);

    await screen.findByText('Vocês entregam em Manaus?');
    expect(screen.queryByText(/não usa ferramentas|ainda não está ativo/)).toBeNull();
  });

  it('avisa que a busca olhou só as mais recentes', async () => {
    api.mockResolvedValue(list({ searchCapped: true }));
    render(<AgentGapsPage />);

    expect(await screen.findByText(/olhou só as 500 lacunas mais recentes/)).toBeTruthy();
  });

  it('"Ver conversa" só aparece quando a conversa ainda existe', async () => {
    api.mockResolvedValue(
      list({
        items: [
          gap({ id: 'g1', dialogAvailable: true }),
          gap({ id: 'g2', question: 'Outra?', dialogId: 'chat2', dialogAvailable: false }),
        ],
      }),
    );
    render(<AgentGapsPage />);

    await screen.findByText('Outra?');
    const links = screen.getAllByRole('link', { name: 'Ver conversa' });
    expect(links).toHaveLength(1);
    expect(links[0]!.getAttribute('href')).toBe('/app/agents/ag1/chats/chat1');
  });

  it('busca depois de uma pausa na digitação e filtra por estado', async () => {
    api.mockResolvedValue(list());
    render(<AgentGapsPage />);
    await screen.findByText('Vocês entregam em Manaus?');

    fireEvent.change(screen.getByLabelText('Buscar lacunas'), { target: { value: 'manaus' } });
    await waitFor(() =>
      expect(api).toHaveBeenLastCalledWith('/app/agents/ag1/lacunas?state=PENDENTE&q=manaus'),
    );

    fireEvent.change(screen.getByLabelText('Estado'), { target: { value: 'IGNORADA' } });
    await waitFor(() =>
      expect(api).toHaveBeenLastCalledWith('/app/agents/ag1/lacunas?state=IGNORADA&q=manaus'),
    );
  });

  it('carrega mais com o cursor devolvido', async () => {
    api.mockResolvedValueOnce(list({ nextCursor: 'cur' }));
    api.mockResolvedValueOnce(list({ items: [gap({ id: 'g2', question: 'Segunda?' })] }));
    render(<AgentGapsPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Carregar mais' }));

    expect(await screen.findByText('Segunda?')).toBeTruthy();
    expect(api).toHaveBeenLastCalledWith('/app/agents/ag1/lacunas?state=PENDENTE&cursor=cur');
  });

  it('ignorar tira a lacuna da lista de pendentes', async () => {
    api.mockResolvedValueOnce(list());
    render(<AgentGapsPage />);
    api.mockResolvedValue(gap({ state: 'IGNORADA' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Ignorar' }));

    await waitFor(() => expect(screen.queryByText('Vocês entregam em Manaus?')).toBeNull());
    expect(api).toHaveBeenCalledWith('/app/agents/ag1/lacunas/g1/ignorar', {
      method: 'POST',
      body: '{}',
    });
  });

  it('lacuna ignorada oferece Reabrir', async () => {
    api.mockResolvedValue(list({ items: [gap({ state: 'IGNORADA' })] }));
    render(<AgentGapsPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Reabrir' }));

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/app/agents/ag1/lacunas/g1/reabrir', {
        method: 'POST',
        body: '{}',
      }),
    );
  });

  it('criar treinamento abre o modal com a pergunta e, ao salvar, resolve a lacuna', async () => {
    api.mockResolvedValueOnce(list());
    render(<AgentGapsPage />);
    api.mockResolvedValue(gap({ state: 'RESOLVIDA', trainingId: 'tr1' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Criar treinamento' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Vocês entregam em Manaus?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'salvar treinamento' }));

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/app/agents/ag1/lacunas/g1/resolver', {
        method: 'POST',
        body: JSON.stringify({ trainingId: 'tr1' }),
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('se resolver falhar depois de criar o treinamento, tenta de novo sem criar outro', async () => {
    api.mockResolvedValueOnce(list());
    render(<AgentGapsPage />);
    api.mockRejectedValueOnce(new Error('rede'));

    fireEvent.click(await screen.findByRole('button', { name: 'Criar treinamento' }));
    fireEvent.click(screen.getByRole('button', { name: 'salvar treinamento' }));

    expect(
      await screen.findByText(/não foi possível marcar a lacuna como resolvida|rede/i),
    ).toBeTruthy();
    api.mockResolvedValue(gap({ state: 'RESOLVIDA', trainingId: 'tr1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));

    await waitFor(() =>
      expect(api.mock.calls.filter(([path]) => String(path).endsWith('/resolver'))).toHaveLength(2),
    );
    expect(api.mock.calls.filter(([path]) => String(path).endsWith('/trainings'))).toHaveLength(0);
  });

  it('sem permissão de gestão não oferece ações', async () => {
    canManage = false;
    api.mockResolvedValue(list());
    render(<AgentGapsPage />);

    await screen.findByText('Vocês entregam em Manaus?');
    expect(screen.queryByRole('button', { name: 'Ignorar' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Criar treinamento' })).toBeNull();
  });

  it('mostra erro quando a lista falha', async () => {
    api.mockRejectedValue(new Error('falhou'));
    render(<AgentGapsPage />);

    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
