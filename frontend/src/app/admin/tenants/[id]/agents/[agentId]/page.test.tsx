import type {
  AdminAgentAnalysisTotals,
  AdminAgentUsage,
  AdminAgentView,
} from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '@/lib/platform-session';
import AdminAgentPage from './page';

const api = vi.fn();
const stableApi = (...args: unknown[]) => api(...args);
vi.mock('../../../../admin-provider', () => ({ useAdmin: () => ({ api: stableApi }) }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 't1', agentId: 'a1' }) }));

const view = (over: Partial<AdminAgentView> = {}): AdminAgentView => ({
  id: 'a1',
  tenantId: 't1',
  name: 'Atendente',
  type: 'SUPPORT',
  communicationType: 'NORMAL',
  engine: 'internal',
  gptmakerAgentId: null,
  model: 'Mini interno',
  toolsWarning: null,
  status: 'ACTIVE',
  inactiveReason: null,
  behavior: 'Seja cordial.',
  jobName: 'SDR',
  jobSite: null,
  jobDescription: null,
  businessHours: null,
  outOfHoursMessage: null,
  outOfHoursTransfer: true,
  settings: {},
  createdAt: '2026-12-01T12:00:00.000Z',
  updatedAt: '2026-12-01T12:00:00.000Z',
  trainings: [
    {
      id: 'tr1',
      type: 'DOCUMENT',
      status: 'DONE',
      source: 'manual.pdf',
      tags: ['preço'],
      expiresAt: null,
      managed: false,
      createdAt: '2026-12-01T12:00:00.000Z',
    },
  ],
  intentions: [
    {
      id: 'i1',
      name: 'Consultar pedido',
      kind: 'WEBHOOK',
      whenToUse: 'Quando perguntar do pedido',
      active: true,
      managed: false,
    },
  ],
  functions: [],
  ...over,
});

const totals = {
  responses: 3,
  promptTokens: 3000,
  completionTokens: 600,
  costUsd: 0.25,
  costBrl: 1.25,
  credits: 30,
  creditsValueBrl: 3,
  marginBrl: 1.75,
};

const analysisTotals = (over: Partial<AdminAgentAnalysisTotals>): AdminAgentAnalysisTotals => ({
  analyses: 0,
  partial: 0,
  truncated: 0,
  withoutCost: 0,
  promptTokens: 0,
  completionTokens: 0,
  costUsd: 0,
  costBrl: 0,
  credits: 0,
  creditsValueBrl: 0,
  marginBrl: 0,
  avgCostBrl: null,
  ...over,
});

const usage = (over: Partial<AdminAgentUsage> = {}): AdminAgentUsage => ({
  measured: true,
  from: '2026-11-05',
  to: '2026-12-04',
  usdBrl: 5,
  creditValueBrl: 0.1,
  days: [{ date: '2026-12-02', ...totals }],
  totals,
  test: { responses: 0, promptTokens: 0, completionTokens: 0, costUsd: 0, costBrl: 0 },
  analyses: { days: [], totals: analysisTotals({}) },
  ...over,
});

function mockApi(agent: AdminAgentView | Error, use: AdminAgentUsage = usage()) {
  api.mockImplementation((path: string) => {
    if (path.endsWith('/usage') || path.includes('/usage?')) return Promise.resolve(use);
    return agent instanceof Error ? Promise.reject(agent) : Promise.resolve(agent);
  });
}

beforeEach(() => {
  api.mockReset();
});
afterEach(cleanup);

describe('visão do agente no backoffice', () => {
  it('mostra a configuração sem nenhum controle de edição', async () => {
    mockApi(view());
    render(<AdminAgentPage />);
    expect(await screen.findByText('Seja cordial.')).toBeTruthy();
    expect(screen.getByText('Atendente')).toBeTruthy();
    expect(screen.getByText('Motor interno')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /salvar|editar|pausar|excluir/i })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(api).toHaveBeenCalledWith('/admin/tenants/t1/agents/a1');
  });

  it('a aba de conteúdo lista treinamentos e intenções sem o texto do documento', async () => {
    mockApi(view());
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    fireEvent.click(screen.getByRole('tab', { name: 'Conteúdo treinado' }));
    expect(screen.getByText(/Documento · manual\.pdf/)).toBeTruthy();
    expect(screen.getByText(/Tags: preço/)).toBeTruthy();
    expect(screen.getByText('Consultar pedido')).toBeTruthy();
    expect(screen.getByText('Nenhuma função aplicada.')).toBeTruthy();
  });

  it('agente interno: intenções locais (Bitrix24 e API) aparecem, sem aviso de recurso indisponível', async () => {
    mockApi(
      view({
        intentions: [
          {
            id: 'i1',
            name: 'Consultar pedido',
            kind: 'WEBHOOK',
            whenToUse: 'Quando perguntar do pedido',
            active: true,
            managed: false,
          },
          {
            id: 'i2',
            name: 'Registrar lead',
            kind: 'BITRIX',
            whenToUse: 'Quando pedir contato',
            active: false,
            managed: false,
          },
        ],
      }),
    );
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    fireEvent.click(screen.getByRole('tab', { name: 'Conteúdo treinado' }));
    expect(screen.getByText('Consultar pedido')).toBeTruthy();
    expect(screen.getByText('Registrar lead')).toBeTruthy();
    expect(screen.queryByText(/indispon|não disponível|ainda não cobre/i)).toBeNull();
  });

  it('agente interno: a aba de conteúdo explica que o estado é o da indexação', async () => {
    mockApi(view());
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    fireEvent.click(screen.getByRole('tab', { name: 'Conteúdo treinado' }));
    expect(screen.getByText(/estado de cada texto é o da indexação/)).toBeTruthy();
  });

  it('mostra o aviso quando o modelo não executa intenções e há intenção ativa', async () => {
    mockApi(view({ toolsWarning: { activeIntentions: 2 } }));
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    expect(
      screen.getByText(/não executa intenções e ele tem 2 intenção\(ões\) ativa\(s\)/),
    ).toBeTruthy();
  });

  it('sem aviso quando o servidor não manda toolsWarning', async () => {
    mockApi(view());
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    expect(screen.queryByText(/não executa intenções/)).toBeNull();
  });

  it('agente do GPTMaker: a aba de conteúdo não fala de indexação', async () => {
    mockApi(view({ engine: 'gptmaker', gptmakerAgentId: 'gm-1' }));
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    fireEvent.click(screen.getByRole('tab', { name: 'Conteúdo treinado' }));
    expect(screen.queryByText(/indexação/)).toBeNull();
  });

  it('a aba Conversas só aparece para agente do motor interno', async () => {
    mockApi(view());
    const { unmount } = render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    expect(screen.getByRole('tab', { name: 'Conversas' })).toBeTruthy();
    unmount();

    mockApi(view({ engine: 'gptmaker', gptmakerAgentId: 'gm-1' }));
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    expect(screen.queryByRole('tab', { name: 'Conversas' })).toBeNull();
  });

  it('a aba de uso mostra totais, margem e a tabela por dia', async () => {
    mockApi(view());
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    fireEvent.click(screen.getByRole('tab', { name: 'Uso e custo' }));
    expect(await screen.findByText('02/12/2026')).toBeTruthy();
    expect(screen.getAllByText('Margem').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1,75/).length).toBeGreaterThan(0);
    expect(api.mock.calls.some(([p]) => String(p).includes('/usage?from='))).toBe(true);
  });

  it('agente do GPTMaker: a aba de uso avisa que não há medição, sem tabela', async () => {
    mockApi(
      view({ engine: 'gptmaker', gptmakerAgentId: 'gm-1' }),
      usage({ measured: false, days: [] }),
    );
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    fireEvent.click(screen.getByRole('tab', { name: 'Uso e custo' }));
    expect(await screen.findByText(/Sem medição/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('mostra o custo, os créditos e a margem das análises à parte das respostas', async () => {
    const analyses = analysisTotals({
      analyses: 4,
      partial: 1,
      truncated: 2,
      withoutCost: 1,
      promptTokens: 4000,
      completionTokens: 400,
      costUsd: 0.12,
      costBrl: 0.6,
      credits: 15,
      creditsValueBrl: 1.5,
      marginBrl: 0.9,
      avgCostBrl: 0.2,
    });
    mockApi(
      view(),
      usage({ analyses: { days: [{ date: '2026-12-03', ...analyses }], totals: analyses } }),
    );
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    fireEvent.click(screen.getByRole('tab', { name: 'Uso e custo' }));

    const section = await screen.findByRole('region', { name: 'Análises de resposta' });
    expect(within(section).getByText('1 parciais, 2 cortadas')).toBeTruthy();
    expect(within(section).getByText('03/12/2026')).toBeTruthy();
    expect(within(section).getByText(/1 análise\(s\) sem custo informado/)).toBeTruthy();
    expect(within(section).getByText('Custo médio')).toBeTruthy();
  });

  it('sem análises no período, diz isso sem tabela e sem aviso de custo parcial', async () => {
    mockApi(view());
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    fireEvent.click(screen.getByRole('tab', { name: 'Uso e custo' }));
    const section = await screen.findByRole('region', { name: 'Análises de resposta' });
    expect(within(section).getByText('Nenhuma análise no período.')).toBeTruthy();
    expect(within(section).queryByRole('table')).toBeNull();
    expect(within(section).queryByText(/sem custo informado/)).toBeNull();
  });

  it('período sem uso mostra a mensagem, não um erro', async () => {
    mockApi(view(), usage({ days: [] }));
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    fireEvent.click(screen.getByRole('tab', { name: 'Uso e custo' }));
    expect(await screen.findByText('Nenhum uso no período.')).toBeTruthy();
  });

  it('a aba de chamadas de ferramenta fica na ficha e só consulta ao ser aberta', async () => {
    mockApi(view());
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    expect(api.mock.calls.some(([p]) => String(p).includes('/tool-calls'))).toBe(false);
    api.mockImplementation((path: string) =>
      path.includes('/tool-calls')
        ? Promise.resolve({
            measured: true,
            retentionDays: 30,
            from: '2026-11-08',
            to: '2026-12-07',
            summary: [],
            items: [],
            nextCursor: null,
          })
        : Promise.resolve(view()),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Chamadas de ferramenta' }));
    expect(await screen.findByText('Nenhuma chamada de ferramenta no período.')).toBeTruthy();
    expect(api.mock.calls.some(([p]) => String(p).includes('/tool-calls?from='))).toBe(true);
  });

  it('agente inexistente (404): mostra o erro e não o conteúdo', async () => {
    mockApi(new ApiRequestError(404, 'AGENT_NOT_FOUND', 'Agente não encontrado.'));
    render(<AdminAgentPage />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('não encontrado'));
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('auditoria indisponível (503): informa que o conteúdo não foi exibido', async () => {
    mockApi(
      new ApiRequestError(
        503,
        'AUDIT_UNAVAILABLE',
        'Não foi possível registrar o acesso na auditoria; o conteúdo do agente não foi exibido. Tente novamente.',
      ),
    );
    render(<AdminAgentPage />);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('conteúdo do agente não foi exibido'),
    );
    expect(screen.queryByText('Seja cordial.')).toBeNull();
  });

  it('mostra horário de funcionamento e outras configurações', async () => {
    mockApi(
      view({
        businessHours: {
          timezone: 'America/Sao_Paulo',
          days: {
            mon: [{ start: '09:00', end: '18:00' }],
            tue: [],
            wed: [],
            thu: [],
            fri: [],
            sat: [],
            sun: [],
          },
        },
        outOfHoursMessage: 'Voltamos amanhã',
        settings: { maxDailyMessages: 50 },
      }),
    );
    render(<AdminAgentPage />);
    expect(await screen.findByText('Seg: 09:00–18:00')).toBeTruthy();
    expect(screen.getByText('Sáb: fechado')).toBeTruthy();
    expect(screen.getByText('Voltamos amanhã')).toBeTruthy();
    expect(screen.getByText('maxDailyMessages')).toBeTruthy();
    expect(screen.getByText('50')).toBeTruthy();
  });

  it('as setas do teclado trocam de aba e ligam a aba ao painel', async () => {
    mockApi(view());
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    const config = screen.getByRole('tab', { name: 'Configuração' });
    expect(config.getAttribute('tabindex')).toBe('0');
    expect(screen.getByRole('tab', { name: 'Uso e custo' }).getAttribute('tabindex')).toBe('-1');
    fireEvent.keyDown(config, { key: 'ArrowRight' });
    const content = screen.getByRole('tab', { name: 'Conteúdo treinado' });
    expect(content.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(content.id);
    fireEvent.keyDown(content, { key: 'End' });
    const last = screen.getByRole('tab', { name: 'Conversas' });
    expect(last.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(last, { key: 'ArrowRight' });
    expect(config.getAttribute('aria-selected')).toBe('true');
  });

  it('trocar o período consulta o uso de novo com as datas escolhidas', async () => {
    mockApi(view());
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    fireEvent.click(screen.getByRole('tab', { name: 'Uso e custo' }));
    await screen.findByText('02/12/2026');
    fireEvent.change(screen.getByLabelText('Data inicial'), { target: { value: '2026-11-20' } });
    await waitFor(() =>
      expect(api.mock.calls.some(([p]) => String(p).includes('from=2026-11-20'))).toBe(true),
    );
  });

  it('erro ao carregar o uso aparece na aba, sem derrubar a ficha', async () => {
    api.mockImplementation((path: string) =>
      String(path).includes('/usage')
        ? Promise.reject(new ApiRequestError(500, 'HTTP_500', 'x'))
        : Promise.resolve(view()),
    );
    render(<AdminAgentPage />);
    await screen.findByText('Seja cordial.');
    fireEvent.click(screen.getByRole('tab', { name: 'Uso e custo' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Não foi possível carregar o uso.'),
    );
    expect(screen.getByRole('tab', { name: 'Configuração' })).toBeTruthy();
  });

  it('erro genérico do servidor mostra a mensagem padrão em português', async () => {
    mockApi(new ApiRequestError(500, 'HTTP_500', 'boom'));
    render(<AdminAgentPage />);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain(
        'Não foi possível carregar o agente.',
      ),
    );
  });
});
