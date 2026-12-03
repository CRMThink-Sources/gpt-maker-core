import type { BroadcastDetail, BroadcastView } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { ApiRequestError } from '@/lib/platform-session';
import { BroadcastHistory } from './history';

const api = vi.fn();
/** Estável entre renders, como o `api` do provider real (`useMemo`). */
const stableApi = (...args: unknown[]) => api(...args);
vi.mock('../admin-provider', () => ({
  useAdmin: () => ({ api: stableApi }),
}));

const campanha = (overrides: Partial<BroadcastView> = {}): BroadcastView => ({
  id: 'b1',
  title: 'Ativar o trial',
  messages: { 'pt-BR': 'Ative o seu trial.' },
  audienceMode: 'FILTER',
  audienceFilter: { trialNotActivated: true, installedAtLeastDays: 1 },
  tenantCount: 3,
  createdBy: 'op1',
  createdByName: 'Maria Operadora',
  createdAt: '2026-12-03T13:00:00.000Z',
  totals: { sent: 1, pending: 1, failed: 1 },
  ...overrides,
});

const detalhe: BroadcastDetail = {
  ...campanha(),
  tenants: [
    {
      tenantId: 't1',
      domain: 'acme.bitrix24.com.br',
      tenantCode: 'acme',
      status: 'SENT',
      attempts: 1,
      lastError: null,
      sentAt: '2026-12-03T13:01:00.000Z',
    },
    {
      tenantId: 't2',
      domain: 'globex.bitrix24.com.br',
      tenantCode: 'globex',
      status: 'FAILED',
      attempts: 3,
      lastError: 'nenhum destinatário ativo',
      sentAt: null,
    },
    {
      tenantId: 't3',
      domain: 'initech.bitrix24.com.br',
      tenantCode: 'initech',
      status: 'PENDING',
      attempts: 0,
      lastError: null,
      sentAt: null,
    },
  ],
};

function renderScreen() {
  render(
    <I18nProvider>
      <BroadcastHistory />
    </I18nProvider>,
  );
}

describe('Histórico de campanhas', () => {
  beforeEach(() => {
    api.mockReset();
  });
  afterEach(cleanup);

  it('lista a campanha com quem enviou, o público e os totais por situação', async () => {
    api.mockResolvedValue([campanha()]);
    renderScreen();

    expect(await screen.findByText('Ativar o trial')).toBeTruthy();
    expect(screen.getByText('Maria Operadora')).toBeTruthy();
    expect(
      screen.getByText('Filtro inicial: Trial não ativado · Instalado há pelo menos 1 dia'),
    ).toBeTruthy();
    expect(screen.getByText('1 enviados')).toBeTruthy();
    expect(screen.getByText('1 pendentes')).toBeTruthy();
    expect(screen.getByText('1 falhas')).toBeTruthy();
  });

  it('campanha escolhida à mão mostra isso no lugar do filtro; sem pendências, esconde o selo', async () => {
    api.mockResolvedValue([
      campanha({
        audienceMode: 'MANUAL',
        audienceFilter: null,
        totals: { sent: 3, pending: 0, failed: 0 },
      }),
    ]);
    renderScreen();

    expect(await screen.findByText('Portais escolhidos à mão')).toBeTruthy();
    expect(screen.getByText('3 enviados')).toBeTruthy();
    expect(screen.queryByText(/pendentes/)).toBeNull();
    expect(screen.queryByText(/falhas/)).toBeNull();
  });

  it('sem campanhas mostra o estado vazio', async () => {
    api.mockResolvedValue([]);
    renderScreen();
    expect(await screen.findByText('Nenhuma campanha enviada')).toBeTruthy();
  });

  it('o detalhe mostra cada portal com a situação e o motivo da falha', async () => {
    api.mockImplementation((path: string) =>
      Promise.resolve(path.endsWith('/b1') ? detalhe : [campanha()]),
    );
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalhe de Ativar o trial' }));

    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('globex.bitrix24.com.br');
    expect(within(dialog).getByText('Ative o seu trial.')).toBeTruthy();

    const globex = within(dialog).getByText('globex.bitrix24.com.br').closest('tr')!;
    expect(within(globex).getByText('Falhou')).toBeTruthy();
    expect(within(globex).getByText('nenhum destinatário ativo')).toBeTruthy();
    expect(within(globex).getByText('3')).toBeTruthy();

    const acme = within(dialog).getByText('acme.bitrix24.com.br').closest('tr')!;
    expect(within(acme).getByText('Enviado')).toBeTruthy();

    const initech = within(dialog).getByText('initech.bitrix24.com.br').closest('tr')!;
    expect(within(initech).getByText('Pendente')).toBeTruthy();
  });

  it('fechar o detalhe volta para a lista', async () => {
    api.mockImplementation((path: string) =>
      Promise.resolve(path.endsWith('/b1') ? detalhe : [campanha()]),
    );
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalhe de Ativar o trial' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Fechar' }).at(-1)!);

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('"Atualizar" busca a lista de novo e mostra o progresso do envio', async () => {
    api.mockResolvedValueOnce([campanha({ totals: { sent: 0, pending: 3, failed: 0 } })]);
    renderScreen();
    expect(await screen.findByText('3 pendentes')).toBeTruthy();

    api.mockResolvedValueOnce([campanha({ totals: { sent: 3, pending: 0, failed: 0 } })]);
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));

    expect(await screen.findByText('3 enviados')).toBeTruthy();
    expect(screen.queryByText('3 pendentes')).toBeNull();
    expect(api).toHaveBeenCalledTimes(2);
  });

  it('erro ao carregar o detalhe mostra o aviso dentro do modal', async () => {
    api.mockImplementation((path: string) =>
      path.endsWith('/b1')
        ? Promise.reject(new ApiRequestError(500, 'HTTP_500', 'x'))
        : Promise.resolve([campanha()]),
    );
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Ver detalhe de Ativar o trial' }));

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Não foi possível carregar.')).toBeTruthy();
  });

  it('erro ao carregar mostra o aviso', async () => {
    api.mockRejectedValue(new ApiRequestError(500, 'HTTP_500', 'x'));
    renderScreen();
    await waitFor(() =>
      expect(screen.getByText('Não foi possível carregar as campanhas.')).toBeTruthy(),
    );
  });
});
