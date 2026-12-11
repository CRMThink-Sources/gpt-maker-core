import type { NotificationRuleView } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { ApiRequestError } from '@/lib/platform-session';
import { NotificationRules } from './rules';

const api = vi.fn();
const stableApi = (...args: unknown[]) => api(...args);
let role: 'ADMIN' | 'SUPPORT' = 'ADMIN';
vi.mock('../admin-provider', () => ({
  useAdmin: () => ({ api: stableApi }),
  useOperator: () => ({ role }),
}));

const regra = (over: Partial<NotificationRuleView> = {}): NotificationRuleView => ({
  id: 'r1',
  type: 'INVOICE_DUE',
  days: 5,
  messages: { 'pt-BR': 'Vence em {{dias}}', en: 'Due in {{dias}}' },
  enabled: true,
  createdBy: 'op',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
});

/** Responde por rota: lista, prévia e as escritas. */
function serve(
  rules: NotificationRuleView[],
  writes: (path: string, init?: RequestInit) => unknown,
) {
  api.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/admin/notification-rules' && !init) return rules;
    if (path.startsWith('/admin/notification-rules/preview')) return { eligibleTenants: 7 };
    return writes(path, init);
  });
}

function renderScreen() {
  render(
    <I18nProvider>
      <NotificationRules />
    </I18nProvider>,
  );
}

describe('Avisos automáticos (regras)', () => {
  beforeEach(() => {
    api.mockReset();
    role = 'ADMIN';
  });
  afterEach(cleanup);

  it('lista as regras com o quando e os idiomas', async () => {
    serve(
      [regra(), regra({ id: 'r2', type: 'TRIAL_ACTIVATION', days: 2, messages: { 'pt-BR': 'x' } })],
      vi.fn(),
    );
    renderScreen();

    expect(await screen.findByText('Vencimento da fatura')).toBeTruthy();
    expect(screen.getByText('5 dias antes do fim do período')).toBeTruthy();
    expect(screen.getByText('Instalado há 2 dias e sem trial ativado')).toBeTruthy();
    expect(screen.getByText('en')).toBeTruthy();
  });

  it('sem regras mostra o estado vazio', async () => {
    serve([], vi.fn());
    renderScreen();
    expect(await screen.findByText('Nenhuma regra cadastrada')).toBeTruthy();
  });

  it('cria uma regra: valida os dias, mostra a prévia e o alcance e envia', async () => {
    const writes = vi.fn().mockResolvedValue(regra());
    serve([], writes);
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Nova regra' }));

    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    expect(await within(dialog).findByText('Informe os dias (número inteiro).')).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText('Dias antes do vencimento'), {
      target: { value: '5' },
    });
    expect(await within(dialog).findByText(/alcançaria/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Texto em português/), {
      target: { value: 'Vence em {{dias}} ({{data}})' },
    });
    expect(within(dialog).getByText('Vence em 3 dias (15/12/2026)')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(writes).toHaveBeenCalled());
    const [path, init] = writes.mock.calls[0] as [string, RequestInit];
    expect(path).toBe('/admin/notification-rules');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toMatchObject({
      type: 'INVOICE_DUE',
      days: 5,
      messages: { 'pt-BR': 'Vence em {{dias}} ({{data}})' },
    });
  });

  it('recusa marcador desconhecido antes de enviar', async () => {
    const writes = vi.fn();
    serve([], writes);
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Nova regra' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Dias antes do vencimento'), {
      target: { value: '2' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Texto em português/), {
      target: { value: 'Oi {{foo}}' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    expect(await within(dialog).findByText('Marcador desconhecido: {{foo}}')).toBeTruthy();
    expect(writes).not.toHaveBeenCalled();
  });

  it('dias repetidos: mostra a mensagem do servidor e mantém o formulário', async () => {
    const writes = vi
      .fn()
      .mockRejectedValue(
        new ApiRequestError(
          409,
          'NOTIFICATION_RULE_DUPLICATE',
          'Já existe uma regra desse tipo com esse número de dias.',
        ),
      );
    serve([], writes);
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Nova regra' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Dias antes do vencimento'), {
      target: { value: '5' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Texto em português/), {
      target: { value: 'ok' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    expect(
      await within(dialog).findByText('Já existe uma regra desse tipo com esse número de dias.'),
    ).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('a chave desativa a regra mantendo dias e textos', async () => {
    const writes = vi.fn().mockResolvedValue(regra({ enabled: false }));
    serve([regra()], writes);
    renderScreen();
    fireEvent.click(
      await screen.findByRole('switch', { name: /Ativar Vencimento da fatura de 5 dias/ }),
    );

    await waitFor(() => expect(writes).toHaveBeenCalled());
    const [path, init] = writes.mock.calls[0] as [string, RequestInit];
    expect(path).toBe('/admin/notification-rules/r1');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({
      days: 5,
      enabled: false,
      messages: { 'pt-BR': 'Vence em {{dias}}', en: 'Due in {{dias}}' },
    });
  });

  it('exclui só depois de confirmar', async () => {
    const writes = vi.fn().mockResolvedValue(undefined);
    serve([regra()], writes);
    renderScreen();
    fireEvent.click(
      await screen.findByRole('button', { name: /Excluir Vencimento da fatura de 5 dias/ }),
    );
    expect(writes).not.toHaveBeenCalled();

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Excluir' }));
    await waitFor(() => expect(writes).toHaveBeenCalled());
    expect((writes.mock.calls[0] as [string, RequestInit])[1].method).toBe('DELETE');
  });

  it('operador de suporte só consulta: sem criar, editar, excluir nem ligar', async () => {
    role = 'SUPPORT';
    serve([regra()], vi.fn());
    renderScreen();

    await screen.findByText('Vencimento da fatura');
    expect(screen.queryByRole('button', { name: 'Nova regra' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Editar/ })).toBeNull();
    expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(true);
  });
});
