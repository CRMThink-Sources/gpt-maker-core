import type { TenantNotificationRuleView } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { TenantNotificationRules } from './notification-rules';

const api = vi.fn();
const stableApi = (...args: unknown[]) => api(...args);
let role: 'ADMIN' | 'SUPPORT' = 'ADMIN';
vi.mock('../../admin-provider', () => ({
  useAdmin: () => ({ api: stableApi }),
  useOperator: () => ({ role }),
}));

const view = (
  id: string,
  days: number,
  state: TenantNotificationRuleView['state'],
): TenantNotificationRuleView => ({
  state,
  rule: {
    id,
    type: 'INVOICE_DUE',
    days,
    messages: { 'pt-BR': 'x' },
    enabled: state !== 'DISABLED_GLOBAL',
    createdBy: 'op',
    createdAt: '',
    updatedAt: '',
  },
});

function renderScreen() {
  render(
    <I18nProvider>
      <TenantNotificationRules tenantId="t1" />
    </I18nProvider>,
  );
}

describe('Avisos automáticos do portal', () => {
  beforeEach(() => {
    api.mockReset();
    role = 'ADMIN';
  });
  afterEach(cleanup);

  it('mostra o estado efetivo de cada regra', async () => {
    api.mockResolvedValue([
      view('r1', 5, 'ACTIVE'),
      view('r2', 3, 'DISABLED_TENANT'),
      view('r3', 1, 'DISABLED_GLOBAL'),
    ]);
    renderScreen();

    expect(await screen.findByText(/5 dias antes do fim do período · Ativa/)).toBeTruthy();
    expect(
      screen.getByText(/3 dias antes do fim do período · Desativada neste portal/),
    ).toBeTruthy();
    expect(screen.getByText(/1 dia antes do fim do período · Desativada para todos/)).toBeTruthy();
    expect(
      screen.getByRole('switch', { name: /de 5 dias neste portal/ }).getAttribute('aria-checked'),
    ).toBe('true');
    expect(
      screen.getByRole('switch', { name: /de 3 dias neste portal/ }).getAttribute('aria-checked'),
    ).toBe('false');
  });

  it('desligar a regra chama a API do portal e atualiza o estado', async () => {
    api.mockImplementation(async (_path: string, init?: RequestInit) =>
      init ? [view('r1', 5, 'DISABLED_TENANT')] : [view('r1', 5, 'ACTIVE')],
    );
    renderScreen();
    fireEvent.click(await screen.findByRole('switch', { name: /de 5 dias neste portal/ }));

    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: /de 5 dias neste portal/ }).getAttribute('aria-checked'),
      ).toBe('false'),
    );
    const [path, init] = api.mock.calls[1] as [string, RequestInit];
    expect(path).toBe('/admin/tenants/t1/notification-rules/r1');
    expect(JSON.parse(init.body as string)).toEqual({ enabled: false });
  });

  it('regra desativada para todos não pode ser ligada só neste portal', async () => {
    api.mockResolvedValue([view('r3', 1, 'DISABLED_GLOBAL')]);
    renderScreen();
    expect((await screen.findByRole('switch')).hasAttribute('disabled')).toBe(true);
  });

  it('suporte só consulta', async () => {
    role = 'SUPPORT';
    api.mockResolvedValue([view('r1', 5, 'ACTIVE')]);
    renderScreen();
    expect((await screen.findByRole('switch')).hasAttribute('disabled')).toBe(true);
  });
});
