import type { McpConnectionView, McpToolView } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '@/lib/platform-session';
import { McpConnectionsCard } from './mcp-connections-card';

const api = vi.fn();
const stableApi = (...a: unknown[]) => api(...a);
let canManage = true;
let agentStatus = 'ACTIVE';
let engine = 'gptmaker';
vi.mock('../../session-provider', () => ({
  useAppSession: () => ({
    session: { canManage },
    api: stableApi,
    config: { apiBaseUrl: 'https://api.exemplo.com' },
  }),
}));
vi.mock('./agent-context', () => ({
  useAgent: () => ({ agent: { id: 'ag1', name: 'Ana', status: agentStatus, engine } }),
}));

const connection = (patch: Partial<McpConnectionView> = {}): McpConnectionView => ({
  id: 'c1',
  name: 'ERP',
  description: 'Pedidos',
  url: 'https://mcp.exemplo.com/mcp',
  urlType: 'STREAMABLEHTTP',
  authType: 'HEADERS',
  headerNames: ['Authorization'],
  status: 'connected',
  lastError: null,
  authorizationUrl: null,
  toolsTruncated: false,
  createdAt: '2026-11-12T10:00:00Z',
  ...patch,
});

const tool = (patch: Partial<McpToolView> = {}): McpToolView => ({
  id: 't1',
  name: 'consultar_pedido',
  description: 'Busca o pedido',
  active: true,
  notice: null,
  ...patch,
});

beforeEach(() => {
  api.mockReset();
  canManage = true;
  agentStatus = 'ACTIVE';
  engine = 'gptmaker';
});
afterEach(cleanup);

/** Preenche o formulário de nova conexão com valores válidos. */
function fillValid(dialog: HTMLElement) {
  fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: 'ERP' } });
  fireEvent.change(within(dialog).getByLabelText(/^Descrição/), { target: { value: 'Pedidos' } });
  fireEvent.change(within(dialog).getByLabelText(/^URL do servidor/), {
    target: { value: 'https://mcp.exemplo.com/mcp' },
  });
}

describe('bloco Conexões MCP', () => {
  it('lista as conexões com estado e sem valor de cabeçalho', async () => {
    api.mockResolvedValueOnce([connection()]);
    render(<McpConnectionsCard />);
    expect(await screen.findByText('ERP')).toBeTruthy();
    expect(screen.getByText('Conectado')).toBeTruthy();
    expect(document.body.textContent).not.toContain('Bearer');
  });

  it('mostra o motivo quando a conexão está com erro', async () => {
    api.mockResolvedValueOnce([connection({ status: 'error', lastError: 'Conexão perdida' })]);
    render(<McpConnectionsCard />);
    expect(await screen.findByText('Conexão perdida')).toBeTruthy();
  });

  it('falha ao carregar: mostra o erro e "Tentar de novo" recarrega', async () => {
    api.mockRejectedValueOnce(new ApiRequestError(502, 'MCP_CONNECTION_FAILED', 'Falhou'));
    api.mockResolvedValueOnce([connection()]);
    render(<McpConnectionsCard />);
    expect(await screen.findByText('Falhou')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('ERP')).toBeTruthy();
    expect(screen.queryByText('Falhou')).toBeNull();
  });

  it('cria uma conexão com cabeçalho e recarrega a lista', async () => {
    api.mockResolvedValueOnce([]);
    api.mockResolvedValueOnce(connection());
    api.mockResolvedValueOnce([connection()]);
    render(<McpConnectionsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar conexão' }));

    const dialog = await screen.findByRole('dialog');
    fillValid(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Adicionar cabeçalho' }));
    fireEvent.change(within(dialog).getByLabelText('Nome do cabeçalho 1'), {
      target: { value: 'Authorization' },
    });
    fireEvent.change(within(dialog).getByLabelText('Valor do cabeçalho 1'), {
      target: { value: 'Bearer abc' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(api).toHaveBeenCalledTimes(3));
    const [path, init] = api.mock.calls[1]!;
    expect(path).toBe('/app/agents/ag1/mcp-connections');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toMatchObject({
      authType: 'HEADERS',
      headers: [{ name: 'Authorization', value: 'Bearer abc' }],
    });
    expect(await screen.findByText('ERP')).toBeTruthy();
  });

  it('não deixa salvar com campos vazios nem com URL insegura, e explica a URL', async () => {
    api.mockResolvedValueOnce([]);
    render(<McpConnectionsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar conexão' }));
    const dialog = await screen.findByRole('dialog');
    const save = within(dialog).getByRole('button', { name: 'Salvar' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fillValid(dialog);
    expect(save.disabled).toBe(false);

    fireEvent.change(within(dialog).getByLabelText(/^URL do servidor/), {
      target: { value: 'https://localhost/mcp' },
    });
    expect(save.disabled).toBe(true);
    expect(within(dialog).getByText(/endereço local ou de rede privada/)).toBeTruthy();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('edita sem reenviar o valor do cabeçalho', async () => {
    api.mockResolvedValueOnce([connection()]);
    api.mockResolvedValueOnce(connection({ name: 'ERP 2' }));
    api.mockResolvedValueOnce([connection({ name: 'ERP 2' })]);
    render(<McpConnectionsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Editar ERP' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: 'ERP 2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(api).toHaveBeenCalledTimes(3));
    const [path, init] = api.mock.calls[1]!;
    expect(path).toBe('/app/agents/ag1/mcp-connections/c1');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body).headers).toEqual([{ name: 'Authorization' }]);
  });

  it('remover um cabeçalho na edição o tira do envio', async () => {
    api.mockResolvedValueOnce([connection()]);
    api.mockResolvedValueOnce(connection({ authType: 'NO_OAUTH', headerNames: [] }));
    api.mockResolvedValueOnce([]);
    render(<McpConnectionsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Editar ERP' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remover cabeçalho 1' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(api).toHaveBeenCalledTimes(3));
    expect(JSON.parse(api.mock.calls[1]![1].body)).toMatchObject({
      authType: 'NO_OAUTH',
      headers: [],
    });
  });

  it('mostra o erro da API ao falhar e mantém o formulário aberto', async () => {
    api.mockResolvedValueOnce([]);
    api.mockRejectedValueOnce(
      new ApiRequestError(
        422,
        'MCP_CONNECTION_FAILED',
        'Não foi possível conectar ao servidor MCP',
      ),
    );
    render(<McpConnectionsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar conexão' }));
    const dialog = await screen.findByRole('dialog');
    fillValid(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    expect(
      await within(dialog).findByText('Não foi possível conectar ao servidor MCP'),
    ).toBeTruthy();
  });

  it('desativa uma ferramenta', async () => {
    api.mockResolvedValueOnce([connection()]);
    api.mockResolvedValueOnce([tool()]);
    api.mockResolvedValueOnce(tool({ active: false }));
    render(<McpConnectionsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ferramentas de ERP' }));
    const toggle = await screen.findByRole('switch', { name: 'Ferramenta consultar_pedido' });
    fireEvent.click(toggle);

    await waitFor(() => expect(api).toHaveBeenCalledTimes(3));
    const [path, init] = api.mock.calls[2]!;
    expect(path).toBe('/app/agents/ag1/mcp-connections/c1/tools/t1');
    expect(JSON.parse(init.body)).toEqual({ active: false });
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'));
  });

  it('erro ao alterar a ferramenta mostra a mensagem e mantém o estado', async () => {
    api.mockResolvedValueOnce([connection()]);
    api.mockResolvedValueOnce([tool()]);
    api.mockRejectedValueOnce(new ApiRequestError(503, 'MCP_CONNECTION_FAILED', 'Indisponível'));
    render(<McpConnectionsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ferramentas de ERP' }));
    const toggle = await screen.findByRole('switch', { name: 'Ferramenta consultar_pedido' });
    fireEvent.click(toggle);
    expect(await screen.findByText('Indisponível')).toBeTruthy();
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });

  it('sincroniza e mostra a ferramenta nova desativada', async () => {
    api.mockResolvedValueOnce([connection()]);
    api.mockResolvedValueOnce([tool()]);
    api.mockResolvedValueOnce([tool(), tool({ id: 't2', name: 'cancelar_pedido', active: false })]);
    render(<McpConnectionsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ferramentas de ERP' }));
    await screen.findByRole('switch', { name: 'Ferramenta consultar_pedido' });
    fireEvent.click(screen.getByRole('button', { name: 'Sincronizar' }));

    const novo = await screen.findByRole('switch', { name: 'Ferramenta cancelar_pedido' });
    expect(novo.getAttribute('aria-checked')).toBe('false');
    expect(api.mock.calls[2]![0]).toBe('/app/agents/ag1/mcp-connections/c1/sync');
    expect(api.mock.calls[2]![1].method).toBe('POST');
  });

  it('servidor sem ferramentas mostra o estado vazio', async () => {
    api.mockResolvedValueOnce([connection()]);
    api.mockResolvedValueOnce([]);
    render(<McpConnectionsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ferramentas de ERP' }));
    expect(await screen.findByText('O servidor não expõe ferramentas.')).toBeTruthy();
  });

  it('remove depois de confirmar', async () => {
    api.mockResolvedValueOnce([connection()]);
    api.mockResolvedValueOnce(undefined);
    api.mockResolvedValueOnce([]);
    render(<McpConnectionsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remover ERP' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remover' }));
    await waitFor(() => expect(api.mock.calls[1]![1].method).toBe('DELETE'));
    expect(await screen.findByText('Este agente ainda não tem conexões MCP.')).toBeTruthy();
  });

  it('sem permissão de gestão não oferece alterar e as ferramentas ficam só de leitura', async () => {
    canManage = false;
    api.mockResolvedValueOnce([connection()]);
    api.mockResolvedValueOnce([tool()]);
    render(<McpConnectionsCard />);
    await screen.findByText('ERP');
    expect(screen.queryByRole('button', { name: 'Adicionar conexão' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Editar ERP' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remover ERP' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Ferramentas de ERP' }));
    const toggle = (await screen.findByRole('switch', {
      name: 'Ferramenta consultar_pedido',
    })) as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Sincronizar' })).toBeNull();
  });

  it('agente fora de sincronia esconde as ações de escrita', async () => {
    agentStatus = 'OUT_OF_SYNC';
    api.mockResolvedValueOnce([connection()]);
    render(<McpConnectionsCard />);
    await screen.findByText('ERP');
    expect(screen.queryByRole('button', { name: 'Adicionar conexão' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Editar ERP' })).toBeNull();
  });
});

describe('OAuth no agente de motor interno', () => {
  const popup = { location: { href: '' }, close: vi.fn(), closed: false };

  beforeEach(() => {
    engine = 'internal';
    popup.location.href = '';
    popup.close.mockReset();
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
  });
  afterEach(() => vi.restoreAllMocks());

  it('agente do GPTMaker não oferece OAuth', async () => {
    engine = 'gptmaker';
    api.mockResolvedValueOnce([]);
    render(<McpConnectionsCard />);

    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar conexão' }));

    expect(screen.queryByLabelText('Autenticação')).toBeNull();
  });

  it('escolher OAuth esconde os cabeçalhos e salvar abre a janela do provedor', async () => {
    api.mockResolvedValueOnce([]);
    api.mockResolvedValueOnce(
      connection({
        authType: 'OAUTH',
        status: 'pending_auth',
        headerNames: [],
        authorizationUrl: 'https://auth.exemplo.com/authorize?x=1',
      }),
    );
    api.mockResolvedValue([]);
    render(<McpConnectionsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar conexão' }));
    const dialog = await screen.findByRole('dialog');
    fillValid(dialog);

    fireEvent.change(within(dialog).getByLabelText('Autenticação'), { target: { value: 'OAUTH' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(popup.location.href).toBe('https://auth.exemplo.com/authorize?x=1'));
    const post = api.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(post![1].body)).toMatchObject({ authType: 'OAUTH', headers: [] });
  });

  it('conexão aguardando mostra "Autorizar"; o aviso da API conclui e recarrega', async () => {
    api.mockResolvedValueOnce([
      connection({ authType: 'OAUTH', status: 'pending_auth', headerNames: [] }),
    ]);
    api.mockResolvedValueOnce(
      connection({
        authType: 'OAUTH',
        status: 'pending_auth',
        headerNames: [],
        authorizationUrl: 'https://auth.exemplo.com/authorize?x=1',
      }),
    );
    api.mockResolvedValue([connection({ authType: 'OAUTH', headerNames: [] })]);
    render(<McpConnectionsCard />);

    fireEvent.click(await screen.findByRole('button', { name: 'Autorizar ERP' }));
    await waitFor(() => expect(popup.location.href).toContain('auth.exemplo.com'));
    expect(screen.getByRole('button', { name: 'Cancelar autorização de ERP' })).toBeTruthy();

    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://api.exemplo.com',
        source: popup as unknown as MessageEventSource,
        data: { type: 'mcp-oauth', status: 'connected' },
      }),
    );

    expect(await screen.findByText('Conexão autorizada.')).toBeTruthy();
    expect(popup.close).toHaveBeenCalled();
  });

  it('aviso de outra origem é ignorado', async () => {
    api.mockResolvedValueOnce([
      connection({ authType: 'OAUTH', status: 'reauth_required', headerNames: [] }),
    ]);
    api.mockResolvedValueOnce(
      connection({ authorizationUrl: 'https://auth.exemplo.com/authorize?x=1' }),
    );
    render(<McpConnectionsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Autorizar ERP' }));
    await waitFor(() => expect(popup.location.href).toContain('auth.exemplo.com'));

    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://evil.com',
        source: popup as unknown as MessageEventSource,
        data: { type: 'mcp-oauth', status: 'connected' },
      }),
    );

    expect(screen.queryByText('Conexão autorizada.')).toBeNull();
  });

  it('avisa que o chat de teste executa as ferramentas de verdade', async () => {
    api.mockResolvedValueOnce([connection()]);
    render(<McpConnectionsCard />);

    expect(await screen.findByText(/chama as ferramentas MCP de verdade/)).toBeTruthy();
  });

  it('Cancelar descarta a autorização em curso', async () => {
    api.mockResolvedValueOnce([
      connection({ authType: 'OAUTH', status: 'pending_auth', headerNames: [] }),
    ]);
    api.mockResolvedValueOnce(
      connection({ authorizationUrl: 'https://auth.exemplo.com/authorize?x=1' }),
    );
    api.mockResolvedValue(undefined);
    render(<McpConnectionsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Autorizar ERP' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar autorização de ERP' }));

    await waitFor(() =>
      expect(
        api.mock.calls.some(
          ([path, init]) => String(path).endsWith('/oauth/authorize') && init?.method === 'DELETE',
        ),
      ).toBe(true),
    );
  });

  it('pop-up bloqueado: avisa e não chama a API', async () => {
    api.mockResolvedValueOnce([
      connection({ authType: 'OAUTH', status: 'pending_auth', headerNames: [] }),
    ]);
    vi.spyOn(window, 'open').mockReturnValue(null);
    render(<McpConnectionsCard />);

    fireEvent.click(await screen.findByRole('button', { name: 'Autorizar ERP' }));

    expect(await screen.findByText(/Libere os pop-ups/)).toBeTruthy();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('Cancelar fecha a janela do provedor', async () => {
    api.mockResolvedValueOnce([
      connection({ authType: 'OAUTH', status: 'pending_auth', headerNames: [] }),
    ]);
    api.mockResolvedValueOnce(
      connection({ authorizationUrl: 'https://auth.exemplo.com/authorize?x=1' }),
    );
    api.mockResolvedValue(undefined);
    render(<McpConnectionsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Autorizar ERP' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar autorização de ERP' }));

    await waitFor(() => expect(popup.close).toHaveBeenCalled());
  });
});
