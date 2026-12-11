import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import AgentIntentionsPage from './page';

const api = vi.fn();
// A mesma função a cada render, como o `api` da sessão real: a leitura não pode repetir à toa.
const stableApi = (...a: unknown[]) => api(...a);
let engine: 'gptmaker' | 'internal' = 'internal';

vi.mock('../../../session-provider', () => ({
  useAppSession: () => ({ session: { canManage: true }, api: stableApi }),
}));
vi.mock('../agent-context', () => ({
  useAgent: () => ({ agent: { id: 'ag1', status: 'ACTIVE', engine } }),
}));

const intention = (patch: Record<string, unknown> = {}) => ({
  id: 'i1',
  kind: 'WEBHOOK',
  managed: false,
  actions: [],
  name: 'Consultar pedido',
  whenToUse: 'Quando o cliente perguntar pelo pedido',
  fields: [],
  httpMethod: 'GET',
  url: 'https://api.exemplo.com/pedidos',
  headers: [],
  params: [],
  body: null,
  autoGenerateParams: false,
  autoGenerateBody: false,
  responseMode: 'API',
  instructions: null,
  active: true,
  synced: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...patch,
});

const renderPage = () =>
  render(
    <I18nProvider>
      <AgentIntentionsPage />
    </I18nProvider>,
  );

beforeEach(() => {
  api.mockReset();
  engine = 'internal';
});
afterEach(cleanup);

describe('aba Intenções de agente do motor interno', () => {
  it('lista as intenções locais sem aviso de sincronização nem bloqueio', async () => {
    api.mockResolvedValueOnce([intention()]);
    renderPage();

    expect(await screen.findByText('Consultar pedido')).toBeTruthy();
    expect(screen.queryByText('Sincronizando')).toBeNull();
    expect(screen.getByRole('button', { name: /Nova intenção/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Editar' })).toBeTruthy();
  });

  it('sem intenções, oferece criar a primeira', async () => {
    api.mockResolvedValueOnce([]);
    renderPage();
    expect(await screen.findByText('Nenhuma intenção ainda')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Nova intenção/ }).length).toBeGreaterThan(0);
  });

  it('desativar chama a API do agente e recarrega a lista', async () => {
    api.mockResolvedValueOnce([intention()]);
    api.mockResolvedValueOnce(intention({ active: false }));
    api.mockResolvedValueOnce([intention({ active: false })]);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Desativar' }));

    await waitFor(() => expect(screen.getByText('Desativada')).toBeTruthy());
    const [path, init] = api.mock.calls[1]!;
    expect(path).toContain('/app/agents/ag1/intentions/i1');
    expect(init).toMatchObject({ method: 'PUT' });
    expect(JSON.parse((init as { body: string }).body)).toMatchObject({ active: false });
  });

  it('erro do servidor aparece traduzido, sem quebrar a lista', async () => {
    api.mockRejectedValueOnce(new Error('falhou'));
    renderPage();
    expect(await screen.findByText('Não foi possível carregar as intenções.')).toBeTruthy();
  });

  it('agente do GPTMaker com intenção ainda pendente mostra "Sincronizando"', async () => {
    engine = 'gptmaker';
    api.mockResolvedValueOnce([intention({ synced: false })]);
    renderPage();
    expect(await screen.findByText('Sincronizando')).toBeTruthy();
  });
});
