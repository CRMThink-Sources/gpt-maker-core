import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AgentsPage from './page';

const api = vi.fn();
const stableApi = (...a: unknown[]) => api(...a);

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('./session-provider', () => ({
  useAppSession: () => ({ session: { canManage: true }, api: stableApi }),
}));

const agent = (id: string, name: string, status = 'ACTIVE') => ({
  id,
  name,
  status,
  inactiveReason: null,
  avatarUrl: null,
  type: 'SUPPORT',
  model: { id: 'm', displayName: 'GPT', creditsPerResponse: 1 },
});

function routes(channelStatus: () => Promise<unknown>) {
  api.mockImplementation(async (path: string) => {
    if (path === '/app/agents') {
      return {
        agents: [agent('a1', 'Ana'), agent('a2', 'Beto'), agent('a3', 'Caio', 'INACTIVE')],
      };
    }
    if (path === '/app/agent-channels/status') return channelStatus();
    if (path === '/app/trial') return { state: 'unavailable' };
    throw new Error(`rota inesperada ${path}`);
  });
}

const row = async (name: string) =>
  (await screen.findByRole('link', { name })).closest('li') as HTMLElement;

beforeEach(() => {
  api.mockReset();
});
afterEach(cleanup);

describe('lista de agentes: selo de canal', () => {
  it('mostra "Atendendo" e "Sem canal" por agente ativo', async () => {
    routes(async () => ({ a1: 'attending', a2: 'none', a3: 'none' }));
    render(<AgentsPage />);
    expect(await within(await row('Ana')).findByText('Atendendo')).toBeTruthy();
    expect(await within(await row('Beto')).findByText('Sem canal')).toBeTruthy();
  });

  it('agente inativo não recebe selo de canal', async () => {
    routes(async () => ({ a1: 'attending', a2: 'none', a3: 'none' }));
    render(<AgentsPage />);
    await within(await row('Ana')).findByText('Atendendo');
    expect(within(await row('Caio')).queryByText('Sem canal')).toBeNull();
  });

  it('Bitrix indisponível ou falha na consulta: a lista segue sem selos', async () => {
    routes(async () => {
      throw new Error('falhou');
    });
    render(<AgentsPage />);
    expect(await row('Ana')).toBeTruthy();
    expect(screen.queryByText('Sem canal')).toBeNull();
    expect(screen.queryByText('Atendendo')).toBeNull();
  });

  it('estado "unavailable" não vira selo', async () => {
    routes(async () => ({ a1: 'unavailable', a2: 'unavailable', a3: 'unavailable' }));
    render(<AgentsPage />);
    expect(await row('Ana')).toBeTruthy();
    expect(screen.queryByText('Sem canal')).toBeNull();
  });
});

describe('lista de agentes: banner do guia (spec agent-team-guide)', () => {
  afterEach(() => window.localStorage.clear());

  it('a tela inicial mostra o banner com o botão para o guia', async () => {
    routes(async () => ({ a1: 'attending', a2: 'none', a3: 'none' }));
    render(<AgentsPage />);
    await screen.findByRole('link', { name: 'Ana' });
    const link = await screen.findByRole('link', { name: 'Abrir o guia' });
    expect(link.getAttribute('href')).toBe('/app/guia/time-de-atendentes');
  });

  it('o botão fixo do guia continua no cabeçalho depois de fechar o banner', async () => {
    routes(async () => ({ a1: 'attending', a2: 'none', a3: 'none' }));
    render(<AgentsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Fechar banner' }));
    expect(screen.queryByRole('link', { name: 'Abrir o guia' })).toBeNull();
    const fixed = screen.getByRole('link', { name: 'Guia do time de atendentes' });
    expect(fixed.getAttribute('href')).toBe('/app/guia/time-de-atendentes');
  });

  it('o banner aparece também sem nenhum agente e some ao fechar', async () => {
    api.mockImplementation(async (path: string) => {
      if (path === '/app/agents') return { agents: [] };
      if (path === '/app/agent-channels/status') return {};
      if (path === '/app/trial') return { state: 'unavailable' };
      throw new Error(`rota inesperada ${path}`);
    });
    render(<AgentsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Fechar banner' }));
    expect(screen.queryByRole('link', { name: 'Abrir o guia' })).toBeNull();
  });
});
