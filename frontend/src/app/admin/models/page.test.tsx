import type {
  AdminModelView,
  ModelCapabilities,
  AdminTenantRow,
  ModelTenantAccessView,
  OpenRouterCatalogView,
} from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { ApiRequestError } from '@/lib/platform-session';
import AdminModelsPage from './page';

const api = vi.fn();
/** Estável entre renders, como o `api` do provider real (`useMemo`). */
const stableApi = (...args: unknown[]) => api(...args);
let role: 'ADMIN' | 'SUPPORT' = 'ADMIN';
vi.mock('../admin-provider', () => ({
  useAdmin: () => ({ api: stableApi }),
  useOperator: () => ({ id: 'op1', email: 'op@x.com', name: 'Op', role }),
}));

const model = (over: Partial<AdminModelView> = {}): AdminModelView => ({
  id: 'gpt-base',
  code: 'GPT_5_MINI',
  displayName: 'GPT-5 Mini',
  description: null,
  creditsPerResponse: 1,
  active: true,
  isDefault: false,
  isDefaultForNewAgents: false,
  agentsUsing: 0,
  provider: 'gptmaker',
  openrouterModelId: null,
  restrictToTenants: false,
  tenantsAllowed: 0,
  priceSnapshot: null,
  priceDrift: null,
  capabilities: null,
  capabilitiesDrift: null,
  insight: { average: null, real: 0, responses: 0, suggestion: null, stale: false },
  ...over,
});

const internalModel = (over: Partial<AdminModelView> = {}): AdminModelView =>
  model({
    id: 'interno-1',
    code: 'openai/gpt-4.1-mini',
    displayName: 'Mini interno',
    creditsPerResponse: 2,
    provider: 'openrouter',
    openrouterModelId: 'openai/gpt-4.1-mini',
    priceSnapshot: {
      pricePromptUsd: 0.0000004,
      priceCompletionUsd: 0.0000016,
      contextLength: 128_000,
      takenAt: '2026-12-04T13:00:00.000Z',
    },
    ...over,
  });

const drifted = () =>
  internalModel({
    priceDrift: {
      currentPromptUsd: 0.000015,
      currentCompletionUsd: 0.000075,
      suggestedCredits: 12,
    },
  });

const tenantRow = (id: string): AdminTenantRow => ({
  id,
  domain: `${id}.bitrix24.com.br`,
  tenantCode: id,
  installationId: id,
  status: 'ACTIVE',
  locale: 'pt-BR',
  isPartner: false,
  subscription: null,
  balance: { trial: 0, plan: 0, extra: 0, total: 0 },
  agents: { active: 0, total: 0 },
  lastMessageAt: null,
  installedAt: '2026-12-01T10:00:00.000Z',
});

let models: AdminModelView[] = [];
let access: ModelTenantAccessView = { restrictToTenants: false, tenants: [] };
let foundTenants: AdminTenantRow[] = [];
const sent: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];

function route(path: string, init?: RequestInit) {
  const method = init?.method ?? 'GET';
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  if (method !== 'GET') sent.push({ method, path, body });
  if (path === '/admin/models') return Promise.resolve(models);
  if (path === '/admin/models/openrouter/catalog') {
    return Promise.resolve({
      stale: false,
      fetchedAt: '2026-12-04T13:00:00.000Z',
      items: [],
    } satisfies OpenRouterCatalogView);
  }
  if (path === '/admin/models/interno-1/tenants') {
    return Promise.resolve(method === 'PUT' ? body : access);
  }
  if (path.startsWith('/admin/tenants?')) return Promise.resolve(foundTenants);
  if (path === '/admin/models/interno-1/refresh-price') return Promise.resolve({ id: 'interno-1' });
  if (path === '/admin/models/initial' && method === 'DELETE') return Promise.resolve(undefined);
  if (/^\/admin\/models\/[^/]+\/initial$/.test(path) && method === 'POST') {
    return Promise.resolve({ id: path.split('/')[3] });
  }
  return Promise.reject(new Error(`rota inesperada ${method} ${path}`));
}

async function renderPage() {
  render(
    <I18nProvider>
      <AdminModelsPage />
    </I18nProvider>,
  );
  await screen.findByText('Modelos de IA');
}

const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

describe('Modelos de IA no backoffice: modelos internos', () => {
  beforeEach(() => {
    role = 'ADMIN';
    models = [model(), internalModel()];
    access = { restrictToTenants: false, tenants: [] };
    foundTenants = [];
    sent.length = 0;
    api.mockReset();
    api.mockImplementation(route);
  });
  afterEach(cleanup);

  describe('modelo inicial de agente novo', () => {
    it('oferece "Inicial para agentes novos" a modelo ativo, interno ou do GPTMaker', async () => {
      await renderPage();

      for (const name of ['GPT-5 Mini', 'Mini interno']) {
        expect(
          within(rowOf(name)).getByRole('button', { name: 'Inicial para agentes novos' }),
        ).toBeTruthy();
      }
    });

    it('não oferece a marca a modelo inativo nem a modelo sem suporte a ferramentas', async () => {
      models = [
        model({ active: false }),
        internalModel({
          capabilities: {
            supportsTools: false,
            reasoning: false,
            structuredOutputs: false,
            parameters: [],
            inputModalities: ['text'],
            outputModalities: ['text'],
          },
        }),
      ];
      await renderPage();

      expect(
        within(rowOf('GPT-5 Mini')).queryByRole('button', { name: 'Inicial para agentes novos' }),
      ).toBeNull();
      expect(
        within(rowOf('Mini interno')).queryByRole('button', { name: 'Inicial para agentes novos' }),
      ).toBeNull();
    });

    it('marcar chama o endpoint do modelo e recarrega a lista', async () => {
      await renderPage();
      fireEvent.click(
        within(rowOf('Mini interno')).getByRole('button', { name: 'Inicial para agentes novos' }),
      );

      await waitFor(() =>
        expect(sent).toContainEqual(
          expect.objectContaining({ method: 'POST', path: '/admin/models/interno-1/initial' }),
        ),
      );
    });

    it('o marcado mostra o selo, não pode ser inativado nem removido e a marca se remove', async () => {
      models = [model(), internalModel({ isDefaultForNewAgents: true })];
      await renderPage();

      const row = rowOf('Mini interno');
      expect(within(row).getByText('Inicial p/ agentes novos')).toBeTruthy();
      expect(within(row).queryByRole('button', { name: 'Inativar' })).toBeNull();
      expect(within(row).queryByRole('button', { name: 'Remover' })).toBeNull();
      expect(within(row).queryByRole('button', { name: 'Inicial para agentes novos' })).toBeNull();

      fireEvent.click(within(row).getByRole('button', { name: 'Remover marca inicial' }));
      await waitFor(() =>
        expect(sent).toContainEqual(
          expect.objectContaining({ method: 'DELETE', path: '/admin/models/initial' }),
        ),
      );
    });

    it('SUPPORT consulta o selo, mas não vê as ações', async () => {
      role = 'SUPPORT';
      models = [model(), internalModel({ isDefaultForNewAgents: true })];
      await renderPage();

      const row = rowOf('Mini interno');
      expect(within(row).getByText('Inicial p/ agentes novos')).toBeTruthy();
      expect(within(row).queryByRole('button', { name: 'Remover marca inicial' })).toBeNull();
    });
  });

  describe('listagem', () => {
    it('distingue o modelo interno do GPTMaker com selo, preço gravado e situação de portais', async () => {
      await renderPage();

      const internal = rowOf('Mini interno');
      expect(within(internal).getByText('Interno')).toBeTruthy();
      expect(internal.textContent).toContain('Entrada US$ 0,40');
      expect(internal.textContent).toContain('Saída US$ 1,60 por 1M de tokens');
      expect(internal.textContent).toContain('Sem restrição de portal');

      const gptmaker = rowOf('GPT-5 Mini');
      expect(within(gptmaker).queryByText('Interno')).toBeNull();
      expect(within(gptmaker).queryByText(/restrição de portal/)).toBeNull();
    });

    it('mostra quantos portais têm acesso quando o modelo é restrito', async () => {
      models = [internalModel({ restrictToTenants: true, tenantsAllowed: 2 })];
      await renderPage();
      expect(rowOf('Mini interno').textContent).toContain('Restrito a 2 portal(is)');
    });

    it('avisa que o motor próprio ainda não está ativo só quando há modelo interno', async () => {
      await renderPage();
      expect(screen.getByText(/motor próprio de execução ainda não foi ativado/)).toBeTruthy();

      cleanup();
      models = [model()];
      await renderPage();
      expect(screen.queryByText(/motor próprio de execução/)).toBeNull();
    });

    it('não oferece "Tornar padrão" para modelo interno, mas oferece para o do GPTMaker', async () => {
      await renderPage();
      expect(
        within(rowOf('GPT-5 Mini')).getByRole('button', { name: 'Tornar padrão' }),
      ).toBeTruthy();
      expect(
        within(rowOf('Mini interno')).queryByRole('button', { name: 'Tornar padrão' }),
      ).toBeNull();
    });

    it('ADMIN vê todos os botões do cabeçalho; SUPPORT só consulta os parâmetros', async () => {
      await renderPage();
      expect(screen.getByRole('button', { name: /Modelo interno \(OpenRouter\)/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Novo modelo/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Parâmetros de preço' })).toBeTruthy();

      cleanup();
      role = 'SUPPORT';
      await renderPage();
      expect(screen.queryByRole('button', { name: /Modelo interno \(OpenRouter\)/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /Novo modelo/ })).toBeNull();
      expect(screen.getByRole('button', { name: 'Parâmetros de preço' })).toBeTruthy();
    });

    it('o botão de modelo interno abre o cadastro com a lista do OpenRouter', async () => {
      await renderPage();
      fireEvent.click(screen.getByRole('button', { name: /Modelo interno \(OpenRouter\)/ }));
      expect(await screen.findByText('Novo modelo interno (OpenRouter)')).toBeTruthy();
      await waitFor(() => expect(screen.getByLabelText('Buscar modelo')).toBeTruthy());
    });

    it('na remoção de um modelo em uso, o substituto nunca é um modelo interno', async () => {
      models = [
        model({ id: 'velho', displayName: 'Velho', code: 'GPT_OLD', agentsUsing: 3 }),
        model({ id: 'novo', displayName: 'Novo', code: 'GPT_NEW', isDefault: true }),
        internalModel(),
      ];
      await renderPage();
      fireEvent.click(within(rowOf('Velho')).getByRole('button', { name: 'Remover' }));

      const select = within(await screen.findByRole('dialog')).getByRole(
        'combobox',
      ) as HTMLSelectElement;
      const options = within(select)
        .getAllByRole('option')
        .map((o) => o.textContent);
      expect(options).toEqual(['Novo (1/resposta)']);
    });
  });

  describe('divergência de preço', () => {
    it('mostra o aviso com os preços atuais e a sugestão, e o botão de atualizar para ADMIN', async () => {
      models = [drifted()];
      await renderPage();

      const row = rowOf('Mini interno');
      expect(row.textContent).toContain('Preço mudou no OpenRouter');
      expect(row.textContent).toContain('entrada US$ 15,00');
      expect(row.textContent).toContain('saída US$ 75,00');
      expect(row.textContent).toContain('sugerido 12');
      expect(within(row).getByRole('button', { name: 'Atualizar preço' })).toBeTruthy();
    });

    it('sem divergência não há aviso nem botão; SUPPORT vê o aviso sem poder atualizar', async () => {
      await renderPage();
      expect(within(rowOf('Mini interno')).queryByText(/Preço mudou/)).toBeNull();
      expect(
        within(rowOf('Mini interno')).queryByRole('button', { name: 'Atualizar preço' }),
      ).toBeNull();

      cleanup();
      role = 'SUPPORT';
      models = [drifted()];
      await renderPage();
      expect(within(rowOf('Mini interno')).getByText(/Preço mudou/)).toBeTruthy();
      expect(
        within(rowOf('Mini interno')).queryByRole('button', { name: 'Atualizar preço' }),
      ).toBeNull();
    });

    it('mostra o erro do servidor ao atualizar o preço e mantém o diálogo aberto', async () => {
      models = [drifted()];
      api.mockImplementation((path: string, init?: RequestInit) =>
        path === '/admin/models/interno-1/refresh-price'
          ? Promise.reject(
              new ApiRequestError(
                422,
                'OPENROUTER_MODEL_UNAVAILABLE',
                'O OpenRouter não tem preço válido para esse modelo agora',
              ),
            )
          : route(path, init),
      );
      await renderPage();
      fireEvent.click(
        within(rowOf('Mini interno')).getByRole('button', { name: 'Atualizar preço' }),
      );
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Atualizar preço' }));

      expect(await within(dialog).findByText(/não tem preço válido/)).toBeTruthy();
      expect(screen.queryByText('Preço atualizado.')).toBeNull();
    });

    it('o reajuste mostra gravado × atual e só envia depois da confirmação, com o valor escolhido', async () => {
      models = [drifted()];
      await renderPage();
      fireEvent.click(
        within(rowOf('Mini interno')).getByRole('button', { name: 'Atualizar preço' }),
      );

      const dialog = await screen.findByRole('dialog');
      expect(dialog.textContent).toContain('US$ 0,40');
      expect(dialog.textContent).toContain('US$ 15,00');
      expect(
        (within(dialog).getByLabelText(/Créditos por resposta/) as HTMLInputElement).value,
      ).toBe('12');
      expect(sent).toHaveLength(0);

      fireEvent.change(within(dialog).getByLabelText(/Créditos por resposta/), {
        target: { value: '9' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Atualizar preço' }));

      await screen.findByText('Preço atualizado.');
      expect(sent).toEqual([
        {
          method: 'POST',
          path: '/admin/models/interno-1/refresh-price',
          body: { creditsPerResponse: 9 },
        },
      ]);
    });
  });

  describe('capacidades', () => {
    const caps = (over: Partial<ModelCapabilities> = {}): ModelCapabilities => ({
      supportsTools: true,
      reasoning: false,
      structuredOutputs: false,
      parameters: ['tools'],
      inputModalities: ['text'],
      outputModalities: ['text'],
      ...over,
    });

    it('modelo interno mostra os selos gravados; o do GPTMaker não mostra nenhum', async () => {
      models = [model(), internalModel({ capabilities: caps({ reasoning: true }) })];
      await renderPage();

      const internal = rowOf('Mini interno');
      expect(within(internal).getByText('Ferramentas')).toBeTruthy();
      expect(within(internal).getByText('Raciocínio')).toBeTruthy();
      const gptmaker = rowOf('GPT-5 Mini');
      expect(within(gptmaker).queryByText('Ferramentas')).toBeNull();
      expect(within(gptmaker).queryByText('Capacidades não informadas')).toBeNull();
    });

    it('modelo interno sem foto das capacidades mostra "Capacidades não informadas"', async () => {
      await renderPage();
      expect(within(rowOf('Mini interno')).getByText('Capacidades não informadas')).toBeTruthy();
    });

    it('perda de ferramentas aparece em destaque e o ADMIN atualiza só as capacidades, sem custo', async () => {
      models = [
        internalModel({
          capabilities: caps(),
          capabilitiesDrift: {
            current: caps({ supportsTools: false, parameters: [] }),
            recorded: true,
            lostTools: true,
            added: [],
            removed: ['tools'],
          },
        }),
      ];
      await renderPage();

      const row = rowOf('Mini interno');
      expect(
        within(row).getByText('O OpenRouter deixou de informar suporte a ferramentas'),
      ).toBeTruthy();
      fireEvent.click(within(row).getByRole('button', { name: 'Atualizar capacidades' }));

      const dialog = await screen.findByRole('dialog');
      expect(dialog.textContent).toContain('Deixou de informar: Ferramentas');
      expect(within(dialog).queryByLabelText(/Créditos por resposta/)).toBeNull();
      expect(sent).toHaveLength(0);

      fireEvent.click(within(dialog).getByRole('button', { name: 'Atualizar capacidades' }));

      await screen.findByText('Capacidades atualizadas.');
      expect(sent).toEqual([
        { method: 'POST', path: '/admin/models/interno-1/refresh-price', body: {} },
      ]);
    });

    it('SUPPORT vê o aviso de capacidades sem poder atualizar', async () => {
      role = 'SUPPORT';
      models = [
        internalModel({
          capabilitiesDrift: {
            current: caps(),
            recorded: false,
            lostTools: false,
            added: [],
            removed: [],
          },
        }),
      ];
      await renderPage();
      const row = rowOf('Mini interno');
      expect(within(row).getByText('Capacidades ainda não gravadas para este modelo')).toBeTruthy();
      expect(within(row).queryByRole('button', { name: 'Atualizar capacidades' })).toBeNull();
    });
  });

  describe('liberação por portal', () => {
    it('ADMIN liga a restrição, busca e adiciona um portal e salva a lista', async () => {
      foundTenants = [tenantRow('acme'), tenantRow('beta')];
      await renderPage();
      fireEvent.click(within(rowOf('Mini interno')).getByRole('button', { name: 'Portais' }));
      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByText('Nenhum portal na lista.');

      fireEvent.click(within(dialog).getByLabelText(/Restringir aos portais da lista/));
      fireEvent.change(within(dialog).getByLabelText('Buscar portal'), {
        target: { value: 'acme' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Buscar' }));
      fireEvent.click(
        await within(dialog).findByRole('button', { name: 'Adicionar acme.bitrix24.com.br' }),
      );

      expect(within(dialog).getByText('Portais da lista (1)')).toBeTruthy();
      // Quem já está na lista deixa de ser oferecido.
      expect(
        within(dialog).queryByRole('button', { name: 'Adicionar acme.bitrix24.com.br' }),
      ).toBeNull();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
      await screen.findByText('Portais com acesso atualizados.');
      expect(sent).toEqual([
        {
          method: 'PUT',
          path: '/admin/models/interno-1/tenants',
          body: { restrictToTenants: true, tenantIds: ['acme'] },
        },
      ]);
    });

    it('carrega a lista existente, deixa remover um portal e explica que a lista fica guardada sem restrição', async () => {
      access = {
        restrictToTenants: false,
        tenants: [
          { id: 'acme', name: 'acme.bitrix24.com.br' },
          { id: 'beta', name: 'beta.bitrix24.com.br' },
        ],
      };
      await renderPage();
      fireEvent.click(within(rowOf('Mini interno')).getByRole('button', { name: 'Portais' }));
      const dialog = await screen.findByRole('dialog');

      expect(await within(dialog).findByText('Portais da lista (2)')).toBeTruthy();
      expect(within(dialog).getByText(/A lista abaixo fica guardada/)).toBeTruthy();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Remover beta.bitrix24.com.br' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
      await screen.findByText('Portais com acesso atualizados.');
      expect(sent[0]?.body).toEqual({ restrictToTenants: false, tenantIds: ['acme'] });
    });

    it('SUPPORT só consulta: sem alterar a restrição, sem busca e sem salvar', async () => {
      role = 'SUPPORT';
      access = { restrictToTenants: true, tenants: [{ id: 'acme', name: 'acme.bitrix24.com.br' }] };
      await renderPage();
      fireEvent.click(within(rowOf('Mini interno')).getByRole('button', { name: 'Portais' }));
      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByText('acme.bitrix24.com.br');

      expect(
        (within(dialog).getByLabelText(/Restringir aos portais da lista/) as HTMLInputElement)
          .disabled,
      ).toBe(true);
      expect(within(dialog).queryByLabelText('Buscar portal')).toBeNull();
      expect(within(dialog).queryByRole('button', { name: 'Salvar' })).toBeNull();
      expect(within(dialog).queryByRole('button', { name: /Remover acme/ })).toBeNull();
    });

    it('mostra o erro do servidor ao salvar a lista e mantém o diálogo aberto', async () => {
      access = { restrictToTenants: true, tenants: [{ id: 'acme', name: 'acme.bitrix24.com.br' }] };
      api.mockImplementation((path: string, init?: RequestInit) =>
        path === '/admin/models/interno-1/tenants' && init?.method === 'PUT'
          ? Promise.reject(
              new ApiRequestError(422, 'TENANT_NOT_FOUND', 'Há portais na lista que não existem'),
            )
          : route(path, init),
      );
      await renderPage();
      fireEvent.click(within(rowOf('Mini interno')).getByRole('button', { name: 'Portais' }));
      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByText('acme.bitrix24.com.br');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));

      expect(await within(dialog).findByText('Há portais na lista que não existem')).toBeTruthy();
      expect(screen.getByRole('dialog')).toBeTruthy();
    });

    it('SUPPORT vê o aviso de que só administradores alteram a lista', async () => {
      role = 'SUPPORT';
      await renderPage();
      fireEvent.click(within(rowOf('Mini interno')).getByRole('button', { name: 'Portais' }));
      expect(await screen.findByText('Somente administradores alteram esta lista.')).toBeTruthy();
    });

    it('modelo do GPTMaker não tem o botão de portais', async () => {
      await renderPage();
      expect(within(rowOf('GPT-5 Mini')).queryByRole('button', { name: 'Portais' })).toBeNull();
    });
  });
});
