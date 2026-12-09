import type {
  CreditSuggestion,
  ModelCapabilities,
  OpenRouterCatalogItem,
  OpenRouterCatalogView,
} from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { ApiRequestError } from '@/lib/platform-session';
import { InternalModelForm } from './internal-model-form';

const api = vi.fn();
/** Estável entre renders, como o `api` do provider real (`useMemo`). */
const stableApi = (...args: unknown[]) => api(...args);
vi.mock('../admin-provider', () => ({
  useAdmin: () => ({ api: stableApi }),
}));

const suggestion = (credits: number): CreditSuggestion => ({
  credits,
  costUsd: 0.002,
  costBrl: 0.011,
  terms: {
    tokensIn: 3000,
    tokensOut: 500,
    pricePromptUsd: 0.0000004,
    priceCompletionUsd: 0.0000016,
    usdBrl: 5.5,
    marginPct: 100,
    creditValueBrl: 0.0788,
  },
});

const item = (over: Partial<OpenRouterCatalogItem> = {}): OpenRouterCatalogItem => ({
  id: 'openai/gpt-4.1-mini',
  name: 'OpenAI: GPT-4.1 Mini',
  contextLength: 1_047_576,
  pricePromptUsd: 0.0000004,
  priceCompletionUsd: 0.0000016,
  available: true,
  capabilities: null,
  registered: false,
  suggestion: suggestion(1),
  ...over,
});

let view: OpenRouterCatalogView;
let catalogError: Error | null = null;
const posted: Array<{ path: string; body: Record<string, unknown> }> = [];
let postError: Error | null = null;

function route(path: string, init?: RequestInit) {
  if (path === '/admin/models/openrouter/catalog') {
    return catalogError ? Promise.reject(catalogError) : Promise.resolve(view);
  }
  if (path === '/admin/models/internal') {
    posted.push({ path, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return postError ? Promise.reject(postError) : Promise.resolve({ id: 'm1' });
  }
  return Promise.reject(new Error(`rota inesperada ${path}`));
}

function renderForm() {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  render(
    <I18nProvider>
      <InternalModelForm onSaved={onSaved} onClose={onClose} />
    </I18nProvider>,
  );
  return { onSaved, onClose };
}

const row = (name: string) => screen.getByRole('button', { name: new RegExp(name) });

describe('Cadastro de modelo interno (OpenRouter)', () => {
  beforeEach(() => {
    view = {
      stale: false,
      fetchedAt: '2026-12-04T13:00:00.000Z',
      items: [
        item(),
        item({
          id: 'anthropic/claude-opus',
          name: 'Anthropic: Claude Opus',
          pricePromptUsd: 0.000015,
          priceCompletionUsd: 0.000075,
          contextLength: 200_000,
          suggestion: suggestion(12),
        }),
        item({ id: 'google/gemini', name: 'Google: Gemini', registered: true }),
        item({
          id: 'openrouter/auto',
          name: 'Auto Router',
          available: false,
          pricePromptUsd: null,
          priceCompletionUsd: null,
          suggestion: null,
        }),
      ],
    };
    catalogError = null;
    postError = null;
    posted.length = 0;
    api.mockReset();
    api.mockImplementation(route);
  });
  afterEach(cleanup);

  it('lista os modelos com preço por milhão de tokens e contexto', async () => {
    renderForm();

    const mini = await screen.findByRole('button', { name: /GPT-4.1 Mini/ });
    expect(mini.textContent).toContain('Entrada US$ 0,40');
    expect(mini.textContent).toContain('Saída US$ 1,60 por 1M de tokens');
    expect(mini.textContent).toContain('Contexto 1 mi');
    expect(row('Claude Opus').textContent).toContain('Entrada US$ 15,00');
  });

  it('não deixa escolher modelo já cadastrado nem sem preço, e diz o motivo', async () => {
    renderForm();
    await screen.findByRole('button', { name: /GPT-4.1 Mini/ });

    const registered = row('Gemini') as HTMLButtonElement;
    expect(registered.disabled).toBe(true);
    expect(within(registered).getByText('Já cadastrado')).toBeTruthy();
    const noPrice = row('Auto Router') as HTMLButtonElement;
    expect(noPrice.disabled).toBe(true);
    expect(within(noPrice).getByText('Sem preço válido')).toBeTruthy();
  });

  it('a busca filtra por nome ou id e avisa quando nada confere', async () => {
    renderForm();
    await screen.findByRole('button', { name: /GPT-4.1 Mini/ });

    fireEvent.change(screen.getByLabelText('Buscar modelo'), { target: { value: 'claude' } });
    expect(screen.queryByRole('button', { name: /GPT-4.1 Mini/ })).toBeNull();
    expect(row('Claude Opus')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Buscar modelo'), { target: { value: 'xyz' } });
    expect(screen.getByText('Nenhum modelo encontrado.')).toBeTruthy();
  });

  it('ao escolher, preenche nome e créditos pela sugestão e mostra a conta aberta', async () => {
    renderForm();
    fireEvent.click(await screen.findByRole('button', { name: /Claude Opus/ }));

    expect((screen.getByLabelText('Nome') as HTMLInputElement).value).toBe(
      'Anthropic: Claude Opus',
    );
    expect((screen.getByLabelText(/Créditos por resposta/) as HTMLInputElement).value).toBe('12');
    expect(screen.getByText('Conta da sugestão')).toBeTruthy();
    expect(screen.getByText('Sugestão')).toBeTruthy();
    expect(screen.getByText('12 créditos por resposta')).toBeTruthy();
    expect(screen.getByText(/Sugestão: 12/)).toBeTruthy();
  });

  it('cadastra com o valor ajustado pelo operador, e não com a sugestão', async () => {
    const { onSaved } = renderForm();
    fireEvent.click(await screen.findByRole('button', { name: /GPT-4.1 Mini/ }));
    fireEvent.change(screen.getByLabelText(/Créditos por resposta/), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Mini da casa' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(posted).toEqual([
      {
        path: '/admin/models/internal',
        body: {
          openrouterModelId: 'openai/gpt-4.1-mini',
          displayName: 'Mini da casa',
          description: null,
          creditsPerResponse: 3,
          active: true,
        },
      },
    ]);
  });

  it('só habilita o cadastro depois de escolher um modelo', async () => {
    renderForm();
    await screen.findByRole('button', { name: /GPT-4.1 Mini/ });
    expect((screen.getByRole('button', { name: 'Cadastrar' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('recusa créditos inválidos sem chamar o servidor', async () => {
    renderForm();
    fireEvent.click(await screen.findByRole('button', { name: /GPT-4.1 Mini/ }));
    fireEvent.change(screen.getByLabelText(/Créditos por resposta/), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(posted).toHaveLength(0);
  });

  it('mostra o erro do servidor e permite tentar de novo', async () => {
    postError = new ApiRequestError(
      409,
      'MODEL_ALREADY_REGISTERED',
      'Esse modelo do OpenRouter já está cadastrado',
    );
    const { onSaved } = renderForm();
    fireEvent.click(await screen.findByRole('button', { name: /GPT-4.1 Mini/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));

    expect(await screen.findByText('Esse modelo do OpenRouter já está cadastrado')).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: 'Cadastrar' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('avisa quando a lista é uma cópia antiga porque o OpenRouter não respondeu', async () => {
    view = { ...view, stale: true };
    renderForm();
    expect(await screen.findByText(/pode estar desatualizada/)).toBeTruthy();
    expect(row('GPT-4.1 Mini')).toBeTruthy();
  });

  it('com o catálogo indisponível mostra a mensagem e não deixa cadastrar', async () => {
    catalogError = new ApiRequestError(
      503,
      'OPENROUTER_CATALOG_UNAVAILABLE',
      'O catálogo do OpenRouter está indisponível no momento.',
    );
    renderForm();

    expect(await screen.findByText(/catálogo do OpenRouter está indisponível/)).toBeTruthy();
    expect(screen.queryByLabelText('Buscar modelo')).toBeNull();
    expect((screen.getByRole('button', { name: 'Cadastrar' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('limita a lista e orienta a refinar a busca quando há muitos modelos', async () => {
    view = {
      ...view,
      items: Array.from({ length: 80 }, (_, i) =>
        item({ id: `p/modelo-${i}`, name: `Modelo ${i}` }),
      ),
    };
    renderForm();
    await screen.findByRole('button', { name: /Modelo 0/ });

    expect(screen.getAllByRole('button', { name: /^Modelo/ })).toHaveLength(50);
    expect(screen.getByText('Mostrando 50 de 80. Refine a busca para ver os demais.')).toBeTruthy();
  });

  describe('capacidades', () => {
    const caps = (over: Partial<ModelCapabilities> = {}): ModelCapabilities => ({
      supportsTools: true,
      reasoning: true,
      structuredOutputs: false,
      parameters: ['tools', 'reasoning'],
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      ...over,
    });

    beforeEach(() => {
      view = {
        ...view,
        items: [
          item({ capabilities: caps() }),
          item({
            id: 'meta/sem-ferramentas',
            name: 'Meta: Sem Ferramentas',
            capabilities: caps({
              supportsTools: false,
              reasoning: false,
              inputModalities: ['text'],
            }),
          }),
          item({ id: 'x/desconhecido', name: 'X: Desconhecido', capabilities: null }),
        ],
      };
    });

    it('mostra os selos de cada modelo e "Capacidades não informadas" quando desconhecido', async () => {
      renderForm();
      await screen.findByRole('button', { name: /GPT-4.1 Mini/ });

      const mini = row('GPT-4.1 Mini');
      expect(within(mini).getByText('Ferramentas')).toBeTruthy();
      expect(within(mini).getByText('Raciocínio')).toBeTruthy();
      expect(within(mini).getByText('Imagem')).toBeTruthy();
      expect(within(row('Sem Ferramentas')).getByText('Sem ferramentas')).toBeTruthy();
      expect(within(row('Desconhecido')).getByText('Capacidades não informadas')).toBeTruthy();
    });

    it('o filtro "só com ferramentas" esconde os demais e continua selecionável', async () => {
      renderForm();
      await screen.findByRole('button', { name: /GPT-4.1 Mini/ });

      fireEvent.click(screen.getByLabelText('Só modelos com ferramentas'));

      expect(screen.getByRole('button', { name: /GPT-4.1 Mini/ })).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Sem Ferramentas/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /Desconhecido/ })).toBeNull();
      expect((row('GPT-4.1 Mini') as HTMLButtonElement).disabled).toBe(false);
    });

    it('modelo sem capacidades informadas continua selecionável', async () => {
      renderForm();
      await screen.findByRole('button', { name: /GPT-4.1 Mini/ });
      expect((row('Desconhecido') as HTMLButtonElement).disabled).toBe(false);
    });
  });
});
