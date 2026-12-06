import type { PricingSettingsView } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { ApiRequestError } from '@/lib/platform-session';
import { PricingSettingsDialog } from './pricing-settings-dialog';

const api = vi.fn();
/** Estável entre renders, como o `api` do provider real (`useMemo`). */
const stableApi = (...args: unknown[]) => api(...args);
vi.mock('../admin-provider', () => ({
  useAdmin: () => ({ api: stableApi }),
}));

let settings: PricingSettingsView;
let putError: Error | null = null;
const sent: Array<Record<string, unknown>> = [];

function route(path: string, init?: RequestInit) {
  if (path !== '/admin/models/pricing-settings') {
    return Promise.reject(new Error(`rota inesperada ${path}`));
  }
  if (init?.method === 'PUT') {
    sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return putError ? Promise.reject(putError) : Promise.resolve(settings);
  }
  return Promise.resolve(settings);
}

function renderDialog(canEdit = true) {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  render(
    <I18nProvider>
      <PricingSettingsDialog canEdit={canEdit} onSaved={onSaved} onClose={onClose} />
    </I18nProvider>,
  );
  return { onSaved, onClose };
}

const field = (name: RegExp) => screen.getByLabelText(name) as HTMLInputElement;
const loaded = () => screen.findByLabelText(/Valor de 1 crédito/);

describe('Parâmetros de preço', () => {
  beforeEach(() => {
    settings = {
      creditValueBrl: 0.0788,
      usdBrl: 5.5,
      marginPct: 100,
      avgInputTokens: 3000,
      avgOutputTokens: 500,
      updatedBy: 'Ana',
      updatedAt: '2026-12-04T13:00:00.000Z',
    };
    putError = null;
    sent.length = 0;
    api.mockReset();
    api.mockImplementation(route);
  });
  afterEach(cleanup);

  it('mostra os valores atuais e quem alterou o câmbio por último', async () => {
    renderDialog();
    await loaded();

    expect(field(/Valor de 1 crédito/).value).toBe('0.0788');
    expect(field(/Câmbio/).value).toBe('5.5');
    expect(field(/Margem/).value).toBe('100');
    expect(field(/Tokens médios de entrada/).value).toBe('3000');
    expect(field(/Tokens médios de saída/).value).toBe('500');
    expect(screen.getByText(/Última alteração: Ana, em /)).toBeTruthy();
  });

  it('enquanto ninguém alterou, pede para confirmar o câmbio do dia', async () => {
    settings = { ...settings, updatedBy: null };
    renderDialog();
    await loaded();
    expect(screen.getByText(/Ainda no valor de partida/)).toBeTruthy();
  });

  it('ADMIN altera e salva os valores como números', async () => {
    const { onSaved } = renderDialog();
    await loaded();
    fireEvent.change(field(/Câmbio/), { target: { value: '6.1' } });
    fireEvent.change(field(/Margem/), { target: { value: '150' } });
    fireEvent.change(field(/Tokens médios de entrada/), { target: { value: '4000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent).toEqual([
      {
        creditValueBrl: 0.0788,
        usdBrl: 6.1,
        marginPct: 150,
        avgInputTokens: 4000,
        avgOutputTokens: 500,
      },
    ]);
  });

  it('aceita margem zero', async () => {
    const { onSaved } = renderDialog();
    await loaded();
    fireEvent.change(field(/Margem/), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent[0]?.marginPct).toBe(0);
  });

  it.each([
    ['câmbio zero', /Câmbio/, '0'],
    ['margem negativa', /Margem/, '-1'],
    ['valor do crédito vazio', /Valor de 1 crédito/, ''],
    ['tokens de entrada fracionados', /Tokens médios de entrada/, '10.5'],
  ])('recusa %s sem chamar o servidor', async (_nome, label, value) => {
    const { onSaved } = renderDialog();
    await loaded();
    fireEvent.change(field(label), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(sent).toHaveLength(0);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('mostra o erro do servidor e mantém o diálogo aberto', async () => {
    putError = new ApiRequestError(
      422,
      'PRICING_SETTINGS_INVALID',
      'Parâmetros de preço inválidos',
    );
    const { onSaved } = renderDialog();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(await screen.findByText('Parâmetros de preço inválidos')).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: 'Salvar' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('quem só consulta vê os valores bloqueados e sem o botão de salvar', async () => {
    renderDialog(false);
    await loaded();

    expect(field(/Câmbio/).disabled).toBe(true);
    expect(field(/Margem/).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull();
    // O rodapé troca "Cancelar" por "Fechar" (além do X do cabeçalho).
    expect(screen.getAllByRole('button', { name: 'Fechar' }).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole('button', { name: 'Cancelar' })).toBeNull();
  });

  it('avisa quando não consegue carregar os parâmetros', async () => {
    api.mockRejectedValue(new ApiRequestError(500, 'HTTP_500', 'Erro'));
    renderDialog();
    expect(await screen.findByText('Não foi possível carregar os parâmetros.')).toBeTruthy();
    expect(screen.queryByLabelText(/Valor de 1 crédito/)).toBeNull();
  });
});
