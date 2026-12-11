import type { AdminAgentToolCall, AdminAgentToolCalls } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '@/lib/platform-session';
import { ToolCallsTab } from './tool-calls-tab';

const api = vi.fn();
const stableApi = (...args: unknown[]) => api(...args);
vi.mock('../../../../admin-provider', () => ({ useAdmin: () => ({ api: stableApi }) }));

const call = (over: Partial<AdminAgentToolCall> = {}): AdminAgentToolCall => ({
  id: 'c1',
  createdAt: '2026-12-07T16:58:46.000Z',
  kind: 'bitrix',
  toolName: 'registrar_lead_ab12cd',
  outcome: 'ok',
  durationMs: 1200,
  source: 'channel',
  messageId: 'msg-abc',
  ...over,
});

const page = (over: Partial<AdminAgentToolCalls> = {}): AdminAgentToolCalls => ({
  measured: true,
  retentionDays: 30,
  from: '2026-11-08',
  to: '2026-12-07',
  summary: [{ kind: 'bitrix', outcome: 'ok', count: 1, avgMs: 1200 }],
  items: [call()],
  nextCursor: null,
  ...over,
});

const lastPath = () => String(api.mock.calls.at(-1)?.[0]);

beforeEach(() => {
  api.mockReset();
});
afterEach(cleanup);

describe('aba de chamadas de ferramenta', () => {
  it('mostra o resumo e a chamada com origem, nome, resultado, duração e mensagem', async () => {
    api.mockResolvedValue(page());
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);

    expect(await screen.findByText('registrar_lead_ab12cd')).toBeTruthy();
    const table = screen.getByRole('table');
    expect(within(table).getByText('Bitrix24')).toBeTruthy();
    expect(within(table).getByText('Sucesso')).toBeTruthy();
    expect(within(table).getByText('Conversa real')).toBeTruthy();
    expect(within(table).getByText('msg-abc')).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Resumo' })).getByText('Sucesso')).toBeTruthy();
    // A consulta leva o período e nenhum filtro.
    expect(lastPath()).toMatch(/\/tool-calls\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/);
  });

  it('é somente leitura: sem botão de ação nem campo de texto (a lista cabe numa página)', async () => {
    api.mockResolvedValue(page());
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    await screen.findByText('registrar_lead_ab12cd');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('chamada a servidor MCP aparece com a origem "Servidor MCP"', async () => {
    api.mockResolvedValue(
      page({
        items: [call({ kind: 'mcp', toolName: 'mcp_erp_consultar_pedido' })],
        summary: [{ kind: 'mcp', outcome: 'ok', count: 1, avgMs: 800 }],
      }),
    );
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);

    expect(await screen.findByText('mcp_erp_consultar_pedido')).toBeTruthy();
    expect(within(screen.getByRole('table')).getByText('Servidor MCP')).toBeTruthy();
  });

  it('chamada a ferramenta inexistente aparece sem nome', async () => {
    api.mockResolvedValue(
      page({
        items: [call({ kind: 'unknown', toolName: null, outcome: 'not_found' })],
        summary: [{ kind: 'unknown', outcome: 'not_found', count: 1, avgMs: 3 }],
      }),
    );
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    const table = await screen.findByRole('table');
    expect(within(table).getByText('—')).toBeTruthy();
    expect(within(table).getByText('Não encontrada')).toBeTruthy();
  });

  it('filtrar por resultado refaz a consulta com o filtro', async () => {
    api.mockResolvedValue(page());
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    await screen.findByText('registrar_lead_ab12cd');

    api.mockResolvedValue(
      page({
        items: [call({ id: 'c2', kind: 'api', outcome: 'failed', toolName: 'consultar_ab12cd' })],
        summary: [{ kind: 'api', outcome: 'failed', count: 1, avgMs: 900 }],
      }),
    );
    fireEvent.change(screen.getByLabelText('Resultado'), { target: { value: 'failed' } });

    expect(await screen.findByText('consultar_ab12cd')).toBeTruthy();
    expect(lastPath()).toContain('outcome=failed');
    expect(screen.queryByText('registrar_lead_ab12cd')).toBeNull();
  });

  it('separa conversa real e teste pelo filtro', async () => {
    api.mockResolvedValue(page());
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    await screen.findByText('registrar_lead_ab12cd');
    fireEvent.change(screen.getByLabelText('Tipo de conversa'), { target: { value: 'test' } });
    await waitFor(() => expect(lastPath()).toContain('source=test'));
  });

  it('"Carregar mais" acrescenta a próxima página usando o cursor, sem repetir', async () => {
    api.mockResolvedValueOnce(page({ nextCursor: 'cursor-1' }));
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    await screen.findByText('registrar_lead_ab12cd');

    api.mockResolvedValueOnce(
      page({
        items: [call({ id: 'c2', toolName: 'segunda_ab12cd' })],
        nextCursor: null,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));

    expect(await screen.findByText('segunda_ab12cd')).toBeTruthy();
    expect(screen.getByText('registrar_lead_ab12cd')).toBeTruthy();
    expect(lastPath()).toContain('cursor=cursor-1');
    expect(screen.queryByRole('button', { name: 'Carregar mais' })).toBeNull();
  });

  it('falha ao carregar mais avisa e mantém o que já estava na tela', async () => {
    api.mockResolvedValueOnce(page({ nextCursor: 'cursor-1' }));
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    await screen.findByText('registrar_lead_ab12cd');

    api.mockRejectedValueOnce(new Error('rede'));
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));

    expect(await screen.findByText('Não foi possível carregar mais chamadas.')).toBeTruthy();
    expect(screen.getByText('registrar_lead_ab12cd')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Carregar mais' })).toBeTruthy();
  });

  it('período sem chamadas mostra a mensagem, não um erro', async () => {
    api.mockResolvedValue(page({ items: [], summary: [] }));
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    expect(await screen.findByText('Nenhuma chamada de ferramenta no período.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('período que começa antes do prazo de guarda avisa que o antigo não aparece', async () => {
    api.mockResolvedValue(page({ retentionDays: 5 }));
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    await screen.findByText('registrar_lead_ab12cd');
    // O período padrão tem 30 dias e a guarda é de 5: o começo dele já foi apagado.
    expect(screen.getByRole('alert').textContent).toContain('guardados por 5 dias');
  });

  it('período dentro do prazo de guarda não mostra o aviso', async () => {
    api.mockResolvedValue(page({ retentionDays: 90 }));
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    await screen.findByText('registrar_lead_ab12cd');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/Registros guardados por 90 dias/)).toBeTruthy();
  });

  it('agente do GPTMaker: avisa que não há registro, sem tabela', async () => {
    api.mockResolvedValue(page({ measured: false, items: [], summary: [] }));
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    expect(await screen.findByText(/Sem registro/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('erro do servidor aparece como alerta com a mensagem do backend', async () => {
    api.mockImplementation(() =>
      Promise.reject(new ApiRequestError(404, 'AGENT_NOT_FOUND', 'Agente não encontrado.')),
    );
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('não encontrado'));
  });

  it('erro genérico mostra o texto padrão, sem detalhe técnico', async () => {
    api.mockImplementation(() => Promise.reject(new Error('ECONNREFUSED 10.0.0.1')));
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Não foi possível carregar as chamadas.'),
    );
  });
});

describe('aba de chamadas de ferramenta: filtros e "Carregar mais"', () => {
  /** Promessa que o teste resolve ou rejeita quando quiser, para simular resposta lenta. */
  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  it('trocar as datas refaz a consulta com o novo período', async () => {
    api.mockResolvedValue(page());
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    await screen.findByText('registrar_lead_ab12cd');
    fireEvent.change(screen.getByLabelText('Data inicial'), { target: { value: '2026-11-20' } });
    await waitFor(() => expect(lastPath()).toContain('from=2026-11-20'));
    fireEvent.change(screen.getByLabelText('Data final'), { target: { value: '2026-12-01' } });
    await waitFor(() => expect(lastPath()).toContain('to=2026-12-01'));
  });

  it('o botão fica desabilitado enquanto carrega mais', async () => {
    api.mockResolvedValueOnce(page({ nextCursor: 'c1' }));
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    await screen.findByText('registrar_lead_ab12cd');

    const slow = deferred<AdminAgentToolCalls>();
    api.mockReturnValueOnce(slow.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    const busy = await screen.findByRole('button', { name: 'Carregando…' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);

    slow.resolve(page({ items: [call({ id: 'c2', toolName: 'segunda_ab12cd' })] }));
    expect(await screen.findByText('segunda_ab12cd')).toBeTruthy();
  });

  it('trocar o filtro durante "Carregar mais" não leva o erro nem o "Carregando…" à lista nova', async () => {
    const slow = deferred<AdminAgentToolCalls>();
    api.mockImplementation((path: string) => {
      if (path.includes('cursor=c1')) return slow.promise;
      if (path.includes('outcome=failed')) {
        return Promise.resolve(
          page({
            items: [call({ id: 'f1', outcome: 'failed', toolName: 'so_falhas_ab12cd' })],
            nextCursor: 'c9',
          }),
        );
      }
      return Promise.resolve(page({ nextCursor: 'c1' }));
    });
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    await screen.findByText('registrar_lead_ab12cd');

    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    await screen.findByRole('button', { name: 'Carregando…' });
    fireEvent.change(screen.getByLabelText('Resultado'), { target: { value: 'failed' } });
    expect(await screen.findByText('so_falhas_ab12cd')).toBeTruthy();

    // A resposta lenta da lista antiga falha só agora.
    slow.reject(new Error('rede'));
    await new Promise((done) => setTimeout(done, 10));

    expect(screen.queryByText('Não foi possível carregar mais chamadas.')).toBeNull();
    const button = screen.getByRole('button', { name: 'Carregar mais' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });

  it('resposta lenta da busca antiga não sobrescreve a da busca nova', async () => {
    const slow = deferred<AdminAgentToolCalls>();
    api.mockImplementationOnce(() => slow.promise);
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);

    api.mockResolvedValue(page({ items: [call({ id: 'n1', toolName: 'busca_nova_ab12cd' })] }));
    fireEvent.change(screen.getByLabelText('Resultado'), { target: { value: 'failed' } });
    await screen.findByText('busca_nova_ab12cd');

    slow.resolve(page({ items: [call({ id: 'v1', toolName: 'busca_velha_ab12cd' })] }));
    await new Promise((done) => setTimeout(done, 10));
    expect(screen.getByText('busca_nova_ab12cd')).toBeTruthy();
    expect(screen.queryByText('busca_velha_ab12cd')).toBeNull();
  });

  it('voltar a um filtro já paginado recomeça da primeira página, sem reaproveitar as extras', async () => {
    api.mockImplementation((path: string) => {
      if (path.includes('cursor=c1')) {
        return Promise.resolve(
          page({ items: [call({ id: 'x2', toolName: 'pagina_dois_ab12cd' })] }),
        );
      }
      if (path.includes('outcome=failed')) {
        return Promise.resolve(page({ items: [call({ id: 'f1', toolName: 'so_falhas_ab12cd' })] }));
      }
      return Promise.resolve(page({ nextCursor: 'c1' }));
    });
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    await screen.findByText('registrar_lead_ab12cd');
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    await screen.findByText('pagina_dois_ab12cd');

    fireEvent.change(screen.getByLabelText('Resultado'), { target: { value: 'failed' } });
    await screen.findByText('so_falhas_ab12cd');
    fireEvent.change(screen.getByLabelText('Resultado'), { target: { value: '' } });

    await screen.findByText('registrar_lead_ab12cd');
    expect(screen.queryByText('pagina_dois_ab12cd')).toBeNull();
    // O cursor volta a ser o da primeira página.
    expect(screen.getByRole('button', { name: 'Carregar mais' })).toBeTruthy();
  });

  it('sessão expirada ao carregar mais mostra a mensagem do backend', async () => {
    api.mockResolvedValueOnce(page({ nextCursor: 'c1' }));
    render(<ToolCallsTab tenantId="t1" agentId="a1" />);
    await screen.findByText('registrar_lead_ab12cd');

    api.mockImplementationOnce(() =>
      Promise.reject(new ApiRequestError(401, 'SESSION_EXPIRED', 'Sessão expirada.')),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Carregar mais' }));
    expect(await screen.findByText('Sessão expirada.')).toBeTruthy();
    expect(screen.getByText('registrar_lead_ab12cd')).toBeTruthy();
  });
});
