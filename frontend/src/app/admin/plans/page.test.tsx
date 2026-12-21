import type { AdminPlanView } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import AdminPlansPage from './page';

const api = vi.fn();
/** Estável entre renders, como o `api` do provider real (`useMemo`). */
const stableApi = (...args: unknown[]) => api(...args);
vi.mock('../admin-provider', () => ({
  useAdmin: () => ({ api: stableApi }),
  useOperator: () => ({ id: 'op1', email: 'op@x.com', name: 'Op', role: 'ADMIN' }),
}));

const plan = (over: Partial<AdminPlanView> = {}): AdminPlanView => ({
  id: 11,
  name: 'Plano Pro',
  type: 'subscription',
  interval: 'monthly',
  amount: 19700,
  trial: false,
  onPlatform: true,
  rights: {
    active: true,
    creditsPerCycle: 5000,
    creditsPerPackage: null,
    maxTrainings: 20,
    maxDocumentStorageMb: null,
    updatedBy: 'Ana',
    updatedAt: '2026-12-01T10:00:00.000Z',
  },
  subscribers: 3,
  ...over,
});

const sent: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];

function route(path: string, init?: RequestInit) {
  const method = init?.method ?? 'GET';
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  if (method !== 'GET') sent.push({ method, path, body });
  if (path === '/admin/plans') return Promise.resolve({ plans: [plan()], platformError: false });
  if (path === '/admin/plans/11' && method === 'PUT') return Promise.resolve(plan());
  return Promise.reject(new Error(`rota inesperada ${method} ${path}`));
}

async function renderPage() {
  render(
    <I18nProvider>
      <AdminPlansPage />
    </I18nProvider>,
  );
  await screen.findByText('Plano Pro');
}

describe('Planos do backoffice', () => {
  beforeEach(() => {
    sent.length = 0;
    api.mockImplementation(route);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('a lista mostra créditos e limites, sem modelos por plano', async () => {
    await renderPage();

    expect(screen.getByText('5.000 por ciclo')).toBeTruthy();
    expect(screen.getByText(/Treinamentos: 20/)).toBeTruthy();
    expect(screen.queryByText('Só o modelo padrão')).toBeNull();
    expect(screen.queryByText('Modelos e limites')).toBeNull();
  });

  it('a edição não oferece escolha de modelos e salva só créditos e limites', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));

    expect(await screen.findByText('Direitos: Plano Pro')).toBeTruthy();
    expect(screen.queryByText('Modelos de IA permitidos')).toBeNull();
    // Só sobra o checkbox "ativo" do plano; não há um por modelo.
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      method: 'PUT',
      path: '/admin/plans/11',
      body: { type: 'subscription', creditsPerCycle: 5000, maxTrainings: 20 },
    });
    expect(sent[0]!.body).not.toHaveProperty('allowedModelIds');
  });
});
