import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AgentResultsPage from './page';

const api = vi.fn();
const stableApi = (...a: unknown[]) => api(...a);
vi.mock('../../../session-provider', () => ({
  useAppSession: () => ({ session: { canManage: true }, api: stableApi }),
}));
vi.mock('../agent-context', () => ({
  useAgent: () => ({ agent: { id: 'ag1', name: 'Ana', status: 'ACTIVE', engine: 'internal' } }),
}));

const view = (over: object = {}) => ({
  days: 30,
  conversations: 128,
  withoutHandoff: 96,
  handedOff: 32,
  repliedMessages: 540,
  handoffsByReason: [
    { reason: 'INTENTION', count: 20 },
    { reason: 'OUT_OF_HOURS', count: 8 },
    { reason: 'FAILURE', count: 4 },
  ],
  heatmap: Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => (d + h) % 5)),
  timezone: 'America/Sao_Paulo',
  trackingSince: '2026-12-01T12:00:00Z',
  ...over,
});

beforeEach(() => api.mockReset());
afterEach(cleanup);

describe('aba Resultados', () => {
  it('mostra os quatro números com a porcentagem', async () => {
    api.mockResolvedValue(view());
    render(<AgentResultsPage />);

    expect(await screen.findByText('128')).toBeTruthy();
    expect(screen.getByText('Sem transferência')).toBeTruthy();
    expect(screen.getByText('96')).toBeTruthy();
    expect(screen.getByText('75%')).toBeTruthy();
    expect(screen.getByText('Transferidas')).toBeTruthy();
    expect(screen.getByText('32')).toBeTruthy();
    expect(screen.getByText('25%')).toBeTruthy();
    expect(screen.getByText('540')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/app/agents/ag1/resultados?days=30');
  });

  it('troca para 7 dias e refaz a chamada', async () => {
    api.mockResolvedValue(view());
    render(<AgentResultsPage />);
    await screen.findByText('128');

    fireEvent.click(screen.getByRole('button', { name: '7 dias' }));

    await waitFor(() => expect(api).toHaveBeenCalledWith('/app/agents/ag1/resultados?days=7'));
    expect(screen.getByRole('button', { name: '7 dias' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('lista os motivos traduzidos na ordem da API', async () => {
    api.mockResolvedValue(view());
    render(<AgentResultsPage />);
    await screen.findByText('128');

    const items = screen.getAllByTestId('reason-label').map((el) => el.textContent);
    expect(items).toEqual(['Pediu um atendente', 'Fora do horário', 'Falha na resposta']);
  });

  it('mostra o estado vazio sem conversas', async () => {
    api.mockResolvedValue(view({ conversations: 0, withoutHandoff: 0, handedOff: 0 }));
    render(<AgentResultsPage />);

    expect(await screen.findByText(/ainda sem conversas no período/i)).toBeTruthy();
  });

  it('mostra erro de carga', async () => {
    api.mockRejectedValueOnce(new Error('boom'));
    render(<AgentResultsPage />);

    expect(await screen.findByText(/não foi possível carregar/i)).toBeTruthy();
  });

  it('avisa desde quando os motivos são contados', async () => {
    api.mockResolvedValue(view());
    render(<AgentResultsPage />);

    expect(await screen.findByText(/motivos contados desde/i)).toBeTruthy();
  });

  it('avisa que os motivos valem daqui em diante sem data de início', async () => {
    api.mockResolvedValue(view({ trackingSince: null }));
    render(<AgentResultsPage />);

    expect(await screen.findByText(/a partir de agora/i)).toBeTruthy();
  });

  it('nunca usa a palavra "resolvida"', async () => {
    api.mockResolvedValue(view());
    const { container } = render(<AgentResultsPage />);
    await screen.findByText('128');

    expect(container.textContent?.toLowerCase()).not.toMatch(/resolvid/);
  });

  it('começa com 30 dias selecionado', async () => {
    api.mockResolvedValue(view());
    render(<AgentResultsPage />);
    await screen.findByText('128');

    expect(screen.getByRole('button', { name: '30 dias' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('mapa de calor: 7 linhas e cada célula expõe a contagem como texto', async () => {
    api.mockResolvedValue(view());
    render(<AgentResultsPage />);
    await screen.findByText('128');

    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(7);
    const cells = within(rows[1]!).getAllByRole('cell');
    expect(cells).toHaveLength(24);
    expect(cells.map((c) => c.textContent)).toEqual(
      Array.from({ length: 24 }, (_, h) => String((1 + h) % 5)),
    );
    expect(screen.getAllByRole('columnheader')).toHaveLength(25);
  });

  it('mapa de calor: a dica da célula fala em mensagens, não em conversas', async () => {
    api.mockResolvedValue(view());
    render(<AgentResultsPage />);
    await screen.findByText('128');

    const rows = screen.getAllByRole('row').slice(1);
    const titles = within(rows[1]!)
      .getAllByRole('cell')
      .map((c) => c.getAttribute('title') ?? c.querySelector('[title]')?.getAttribute('title'));
    expect(titles[0]).toMatch(/1 mensagem$/);
    expect(titles[1]).toMatch(/2 mensagens$/);
    expect(titles.join(' ')).not.toMatch(/conversa/);
  });

  it('ao trocar o período some o número antigo e mostra carregamento', async () => {
    api.mockResolvedValueOnce(view());
    render(<AgentResultsPage />);
    await screen.findByText('128');

    api.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: '7 dias' }));

    await waitFor(() => expect(screen.queryByText('128')).toBeNull());
    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('erro após trocar o período não mostra números antigos', async () => {
    api.mockResolvedValueOnce(view());
    render(<AgentResultsPage />);
    await screen.findByText('128');

    api.mockRejectedValueOnce(new Error('falhou'));
    fireEvent.click(screen.getByRole('button', { name: '7 dias' }));

    expect(await screen.findByText(/não foi possível carregar/i)).toBeTruthy();
    expect(screen.queryByText('128')).toBeNull();
  });

  it.each(['pt-BR', 'en', 'es'])('results.json de %s não usa "resolvid/resolved/resuelt"', (l) => {
    const text = readFileSync(`src/i18n/messages/${l}/results.json`, 'utf8').toLowerCase();
    expect(text).not.toMatch(/resolvid|resolved|resuelt/);
  });
});
