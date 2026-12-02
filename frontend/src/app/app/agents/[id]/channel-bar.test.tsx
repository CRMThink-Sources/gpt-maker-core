import type { AgentChannelState, ChannelOption } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '@/lib/platform-session';
import { ChannelBar } from './channel-bar';

const api = vi.fn();
const stableApi = (...a: unknown[]) => api(...a);
let canManage = true;
let agentStatus = 'ACTIVE';
vi.mock('../../session-provider', () => ({
  useAppSession: () => ({ session: { canManage }, api: stableApi }),
}));
vi.mock('./agent-context', () => ({
  useAgent: () => ({ agent: { id: 'ag1', name: 'Ana', status: agentStatus } }),
}));

const none: AgentChannelState = { status: 'none' };
const attending = (name = 'WhatsApp Vendas'): AgentChannelState => ({
  status: 'attending',
  channels: [{ id: 7, name }],
});
const option = (patch: Partial<ChannelOption> = {}): ChannelOption => ({
  id: 7,
  name: 'WhatsApp Vendas',
  active: true,
  currentBot: { kind: 'none' },
  ...patch,
});

/** Chamadas à API além da leitura inicial, por método. */
const writes = (method: string) =>
  api.mock.calls.filter(([, init]) => (init as { method?: string } | undefined)?.method === method);

beforeEach(() => {
  api.mockReset();
  canManage = true;
  agentStatus = 'ACTIVE';
});
afterEach(cleanup);

async function openPicker() {
  fireEvent.click(await screen.findByRole('button', { name: 'Colocar para atender' }));
  return screen.findByRole('dialog');
}

describe('faixa Canal de atendimento: estado', () => {
  it('agente sem canal explica o motivo e oferece a ação principal', async () => {
    api.mockResolvedValueOnce(none);
    render(<ChannelBar />);
    expect(
      await screen.findByText(/Sem canal: este atendente de IA ainda não responde clientes/),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Colocar para atender' })).toBeTruthy();
  });

  it('agente atendendo mostra o canal e o acesso ao gerenciamento', async () => {
    api.mockResolvedValueOnce(attending());
    render(<ChannelBar />);
    expect(await screen.findByText('Atendendo no canal WhatsApp Vendas')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Gerenciar canais' })).toBeTruthy();
  });

  it('vários canais: mostra a contagem', async () => {
    api.mockResolvedValueOnce({
      status: 'attending',
      channels: [
        { id: 1, name: 'A' },
        { id: 2, name: 'B' },
      ],
    });
    render(<ChannelBar />);
    expect(await screen.findByText('Atendendo em 2 canais')).toBeTruthy();
  });

  it('Bitrix indisponível: avisa e permite tentar de novo', async () => {
    api.mockResolvedValueOnce({ status: 'unavailable', reason: 'BITRIX_UNAVAILABLE' });
    api.mockResolvedValueOnce(attending());
    render(<ChannelBar />);
    expect(await screen.findByText('Não conseguimos consultar o Bitrix24 agora.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('Atendendo no canal WhatsApp Vendas')).toBeTruthy();
  });

  it('falha na consulta cai em indisponível sem quebrar a página', async () => {
    api.mockRejectedValueOnce(new Error('rede'));
    render(<ChannelBar />);
    expect(await screen.findByText('Não conseguimos consultar o Bitrix24 agora.')).toBeTruthy();
  });

  it('sem permissão de gerenciar: vê o estado, sem botões de alteração', async () => {
    canManage = false;
    api.mockResolvedValueOnce(none);
    render(<ChannelBar />);
    expect(await screen.findByText(/Peça a quem administra o app/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Colocar para atender' })).toBeNull();
  });

  it('agente inativo: orienta a ativar em vez de oferecer a ação', async () => {
    agentStatus = 'INACTIVE';
    api.mockResolvedValueOnce(none);
    render(<ChannelBar />);
    expect(
      await screen.findByText('Ative o atendente de IA para colocá-lo para atender.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Colocar para atender' })).toBeNull();
  });
});

describe('colocar para atender', () => {
  it('escolhe o canal, confirma o efeito e passa a atender', async () => {
    api.mockResolvedValueOnce(none);
    api.mockResolvedValueOnce({ channels: [option(), option({ id: 8, name: 'Site' })] });
    api.mockResolvedValueOnce(attending());
    render(<ChannelBar />);
    const dialog = await openPicker();

    fireEvent.click(await within(dialog).findByRole('radio', { name: /WhatsApp Vendas/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar' }));
    expect(
      within(dialog).getByText(
        /As próximas conversas do canal WhatsApp Vendas passam a ser atendidas por Ana/,
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Colocar para atender' }));

    expect(
      await screen.findByText('Pronto! Ana agora atende no canal WhatsApp Vendas.'),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Atendendo no canal WhatsApp Vendas')).toBeTruthy();
    expect(api).toHaveBeenLastCalledWith('/app/agents/ag1/channel/7', {
      method: 'PUT',
      body: JSON.stringify({ replace: false }),
    });
  });

  it('canal que já tem outro agente: avisa quem sai e só então envia com replace', async () => {
    api.mockResolvedValueOnce(none);
    api.mockResolvedValueOnce({
      channels: [
        option({ currentBot: { kind: 'otherAgent', agentId: 'ag2', agentName: 'Suporte' } }),
      ],
    });
    api.mockResolvedValueOnce(attending());
    render(<ChannelBar />);
    const dialog = await openPicker();
    expect(await within(dialog).findByText(/Hoje atendido por Suporte/)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('radio', { name: /WhatsApp Vendas/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar' }));
    expect(
      within(dialog).getByText(
        'Atenção: hoje este canal é atendido por Suporte. Ele deixa de atender aqui.',
      ),
    ).toBeTruthy();
    expect(writes('PUT')).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Colocar para atender' }));

    await waitFor(() => expect(writes('PUT')).toHaveLength(1));
    expect(JSON.parse((writes('PUT')[0]![1] as { body: string }).body)).toEqual({ replace: true });
  });

  it('canal de outro chatbot (fora do app) também avisa da troca', async () => {
    api.mockResolvedValueOnce(none);
    api.mockResolvedValueOnce({ channels: [option({ currentBot: { kind: 'external' } })] });
    render(<ChannelBar />);
    const dialog = await openPicker();
    fireEvent.click(await within(dialog).findByRole('radio', { name: /WhatsApp Vendas/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar' }));
    expect(within(dialog).getByText(/hoje este canal usa outro chatbot/)).toBeTruthy();
  });

  it('canal inativo não pode ser escolhido', async () => {
    api.mockResolvedValueOnce(none);
    api.mockResolvedValueOnce({ channels: [option({ active: false })] });
    render(<ChannelBar />);
    const dialog = await openPicker();
    const radio = await within(dialog).findByRole('radio', { name: /WhatsApp Vendas/ });
    expect((radio as HTMLButtonElement).disabled).toBe(true);
    expect(
      (within(dialog).getByRole('button', { name: 'Continuar' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('portal sem canais: explica onde criar e permite atualizar a lista', async () => {
    api.mockResolvedValueOnce(none);
    api.mockResolvedValueOnce({ channels: [] });
    api.mockResolvedValueOnce({ channels: [option()] });
    render(<ChannelBar />);
    const dialog = await openPicker();
    expect(await within(dialog).findByText('Você ainda não tem canais abertos')).toBeTruthy();
    expect(within(dialog).getByText(/Contact Center → Canais abertos/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Atualizar lista' }));
    expect(await within(dialog).findByRole('radio', { name: /WhatsApp Vendas/ })).toBeTruthy();
  });

  it('sem permissão no Bitrix: mostra o motivo e o caminho manual, sem esconder o diálogo', async () => {
    api.mockResolvedValueOnce(none);
    api.mockResolvedValueOnce({ channels: [option()] });
    api.mockRejectedValueOnce(new ApiRequestError(403, 'CHANNEL_NO_PERMISSION', 'sem permissão'));
    render(<ChannelBar />);
    const dialog = await openPicker();
    fireEvent.click(await within(dialog).findByRole('radio', { name: /WhatsApp Vendas/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Colocar para atender' }));

    expect(await within(dialog).findByText(/Seu usuário não pode alterar canais/)).toBeTruthy();
    expect(within(dialog).getByText(/Caminho manual no Bitrix24/)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('alguém trocou o bot do canal: volta à escolha com a lista atualizada', async () => {
    api.mockResolvedValueOnce(none);
    api.mockResolvedValueOnce({ channels: [option()] });
    api.mockRejectedValueOnce(
      new ApiRequestError(409, 'CHANNEL_HAS_OTHER_BOT', 'x', {
        channelName: 'WhatsApp Vendas',
        currentBot: { kind: 'external' },
      }),
    );
    api.mockResolvedValueOnce({ channels: [option({ currentBot: { kind: 'external' } })] });
    render(<ChannelBar />);
    const dialog = await openPicker();
    fireEvent.click(await within(dialog).findByRole('radio', { name: /WhatsApp Vendas/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Colocar para atender' }));

    expect(await within(dialog).findByText(/Hoje atendido por outro chatbot/)).toBeTruthy();
    expect(within(dialog).getByText(/já é atendido por outro atendente de IA/)).toBeTruthy();
  });

  it('erro ao buscar canais oferece tentar de novo', async () => {
    api.mockResolvedValueOnce(none);
    api.mockRejectedValueOnce(new ApiRequestError(502, 'CHANNEL_UNAVAILABLE', 'fora'));
    api.mockResolvedValueOnce({ channels: [option()] });
    render(<ChannelBar />);
    const dialog = await openPicker();
    expect(await within(dialog).findByText(/Não conseguimos falar com o Bitrix24/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tentar de novo' }));
    expect(await within(dialog).findByRole('radio', { name: /WhatsApp Vendas/ })).toBeTruthy();
  });

  it('cancelar antes de confirmar não altera nada', async () => {
    api.mockResolvedValueOnce(none);
    api.mockResolvedValueOnce({ channels: [option()] });
    render(<ChannelBar />);
    const dialog = await openPicker();
    await within(dialog).findByRole('radio', { name: /WhatsApp Vendas/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes('PUT')).toHaveLength(0);
  });
});

describe('desligar', () => {
  it('explica o efeito, confirma e volta a "sem canal"', async () => {
    api.mockResolvedValueOnce(attending());
    api.mockResolvedValueOnce(none);
    render(<ChannelBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gerenciar canais' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Desligar: WhatsApp Vendas/ }));
    expect(
      within(dialog).getByText(/deixam de ser atendidas pela IA e vão para a fila/),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Desligar do canal' }));

    expect(await screen.findByText('Ana deixou de atender no canal WhatsApp Vendas.')).toBeTruthy();
    expect(
      screen.getByText(/Sem canal: este atendente de IA ainda não responde clientes/),
    ).toBeTruthy();
    expect(api).toHaveBeenLastCalledWith('/app/agents/ag1/channel/7', { method: 'DELETE' });
  });

  it('cancelar a confirmação não chama a API', async () => {
    api.mockResolvedValueOnce(attending());
    render(<ChannelBar />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gerenciar canais' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Desligar: WhatsApp Vendas/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(writes('DELETE')).toHaveLength(0);
    expect(within(dialog).getByText('Atendendo agora')).toBeTruthy();
  });
});
