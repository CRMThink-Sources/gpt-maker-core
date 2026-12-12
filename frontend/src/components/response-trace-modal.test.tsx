import type { AdminResponseTraceView, ResponseTraceView } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/config';
import { ADMIN_TRACE_LABELS, ResponseTraceModal, type TraceState } from './response-trace-modal';

afterEach(cleanup);

const open = (state: TraceState, onClose = vi.fn()) =>
  render(<ResponseTraceModal labels={ADMIN_TRACE_LABELS} state={state} onClose={onClose} />);

const ready = (over: Partial<ResponseTraceView>): TraceState => ({
  status: 'ready',
  trace: { messageId: 'm1', recorded: true, knowledge: [], tools: [], lookup: null, ...over },
});

describe('ResponseTraceModal: análise por IA', () => {
  const analysis = () => ({
    labels: MESSAGES['pt-BR'].chats.analysis,
    load: vi.fn(() => Promise.resolve({ available: true, credits: 5, items: [] })),
    run: vi.fn(),
    errorMessage: () => 'erro',
  });

  it('com a análise do portal, carrega o estado da resposta aberta', async () => {
    const props = analysis();
    render(
      <ResponseTraceModal
        labels={ADMIN_TRACE_LABELS}
        state={ready({})}
        onClose={vi.fn()}
        analysis={props}
      />,
    );
    expect(await screen.findByRole('button', { name: 'Analisar esta resposta' })).toBeTruthy();
    expect(props.load).toHaveBeenCalledWith('m1');
  });

  it('sem a análise (backoffice) ou sem rastro gravado, o painel não aparece', () => {
    open(ready({}));
    expect(screen.queryByText('Analisar com IA')).toBeNull();
    cleanup();
    render(
      <ResponseTraceModal
        labels={ADMIN_TRACE_LABELS}
        state={ready({ recorded: false })}
        onClose={vi.fn()}
        analysis={analysis()}
      />,
    );
    expect(screen.queryByText('Analisar com IA')).toBeNull();
  });
});

describe('ResponseTraceModal', () => {
  it('mostra o carregamento e o erro', () => {
    open({ status: 'loading' });
    expect(screen.getByText('Carregando…')).toBeTruthy();
    cleanup();
    open({ status: 'error', message: 'Falhou feio' });
    expect(screen.getByRole('alert').textContent).toContain('Falhou feio');
  });

  it('explica que o rastro não foi gravado, sem dizer que nada foi usado', () => {
    open(ready({ recorded: false }));
    expect(screen.getByText(/não foram gravados/)).toBeTruthy();
    expect(screen.queryByText(/não usou treinamentos/)).toBeNull();
  });

  it('diz que a resposta não usou treinamento nem ação', () => {
    open(ready({}));
    expect(
      screen.getByText('Esta resposta não usou treinamentos nem executou ações.'),
    ).toBeTruthy();
  });

  it('lista treinamentos com nome, proximidade e trecho; marca removido e cortado', () => {
    open(
      ready({
        knowledge: [
          {
            trainingId: 't1',
            trainingName: 'Horário',
            removed: false,
            distance: 0.12,
            content: 'Das 9h às 18h',
            truncated: false,
          },
          {
            trainingId: 't2',
            trainingName: null,
            removed: true,
            distance: 0.3,
            content: 'Trecho antigo',
            truncated: true,
          },
        ],
      }),
    );
    expect(screen.getByText('Horário')).toBeTruthy();
    expect(screen.getByText('Proximidade 88%')).toBeTruthy();
    expect(screen.getByText('Das 9h às 18h')).toBeTruthy();
    expect(screen.getByText('Treinamento removido')).toBeTruthy();
    expect(screen.getByText('Trecho antigo')).toBeTruthy();
    expect(screen.getByText(/só o início foi guardado/)).toBeTruthy();
  });

  it('avisa quando o treinamento foi achado pelas palavras da pergunta', () => {
    const item = {
      trainingName: 'Plano 11',
      removed: false,
      distance: 0.7,
      content: 'Plano 11 custa R$ 99',
      truncated: false,
    };
    open(
      ready({
        knowledge: [
          { ...item, trainingId: 't1', origin: 'LEXICAL' },
          { ...item, trainingId: 't2', origin: 'VECTOR' },
          { ...item, trainingId: 't3' },
        ],
      }),
    );
    expect(screen.getAllByText('Achado pelas palavras da pergunta')).toHaveLength(1);
  });

  it('mostra a ação com origem, resultado, argumentos e retorno bruto', () => {
    open(
      ready({
        tools: [
          {
            kind: 'api',
            name: 'consultar_pedido',
            outcome: 'ok',
            durationMs: 1057,
            args: '{"pedido":42}',
            output: 'Pedido enviado.',
            detail: '{"status":"enviado"}',
            truncated: false,
          },
          {
            kind: 'unknown',
            name: null,
            outcome: 'not_found',
            durationMs: 1,
            args: '{}',
            output: 'Ferramenta não existe.',
            detail: null,
            truncated: false,
          },
        ],
      }),
    );
    const first = screen.getByText('consultar_pedido').closest('li')!;
    expect(within(first).getByText('API do cliente')).toBeTruthy();
    expect(within(first).getByText('Sucesso')).toBeTruthy();
    expect(within(first).getByText('1057 ms')).toBeTruthy();
    expect(first.textContent).toContain('"pedido": 42');
    expect(within(first).getByText('Pedido enviado.')).toBeTruthy();
    expect(first.textContent).toContain('"status": "enviado"');
    expect(screen.getByText('Ferramenta inexistente')).toBeTruthy();
  });

  it('separa as chamadas MCP das demais ações, cada uma na sua seção e contagem', () => {
    const tool = (kind: 'api' | 'mcp', name: string) => ({
      kind,
      name,
      outcome: 'ok' as const,
      durationMs: 5,
      args: '{}',
      output: `saida ${name}`,
      detail: null,
      truncated: false,
    });
    open(ready({ tools: [tool('api', 'consultar_pedido'), tool('mcp', 'mcp_loja_buscar')] }));

    const actions = screen.getByRole('region', { name: 'Ações executadas' });
    const mcp = screen.getByRole('region', { name: 'Chamadas MCP' });
    expect(within(actions).getByText('consultar_pedido')).toBeTruthy();
    expect(within(actions).queryByText('mcp_loja_buscar')).toBeNull();
    expect(within(mcp).getByText('mcp_loja_buscar')).toBeTruthy();
    expect(within(mcp).getByText('Servidor MCP')).toBeTruthy();
    expect(within(mcp).queryByText('consultar_pedido')).toBeNull();
  });

  it('sem chamada MCP, a seção diz que nenhuma foi feita', () => {
    open(ready({}));
    expect(
      within(screen.getByRole('region', { name: 'Chamadas MCP' })).getByText(
        'Nenhuma chamada MCP foi feita.',
      ),
    ).toBeTruthy();
  });

  it('fecha pelo botão de fechar', () => {
    const onClose = vi.fn();
    open(ready({}), onClose);
    fireEvent.click(screen.getByRole('button', { name: /fechar|close/i }));
    expect(onClose).toHaveBeenCalled();
  });

  describe('prompt enviado (só backoffice)', () => {
    const prompt = {
      system: 'Você é Ana, atendente.',
      truncated: false,
      model: 'openai/modelo',
      maxTokens: 500,
      historyMessages: 3,
      tools: ['registrar_duvida_cea7cc'],
    };
    const adminReady = (over: Record<string, unknown>): TraceState => ({
      status: 'ready',
      trace: {
        messageId: 'm1',
        recorded: true,
        knowledge: [],
        tools: [],
        lookup: null,
        usage: null,
        rounds: null,
        prompt,
        ...over,
      } as AdminResponseTraceView,
    });
    const openAdmin = (state: TraceState) =>
      render(
        <ResponseTraceModal
          labels={ADMIN_TRACE_LABELS}
          state={state}
          onClose={vi.fn()}
          showPrompt
        />,
      );
    const details = () => document.querySelector('details') as HTMLDetailsElement;

    it('mostra o bloco recolhido e, ao abrir, o prompt com modelo, limite, histórico e ferramentas', () => {
      openAdmin(adminReady({}));

      expect(screen.getByText('Prompt enviado')).toBeTruthy();
      expect(details().open).toBe(false);
      fireEvent.click(screen.getByText('Prompt enviado'));
      expect(details().open).toBe(true);
      expect(screen.getByText('Você é Ana, atendente.')).toBeTruthy();
      expect(screen.getByText('openai/modelo')).toBeTruthy();
      expect(screen.getByText('500')).toBeTruthy();
      expect(screen.getByText('registrar_duvida_cea7cc')).toBeTruthy();
    });

    it('mostra o bloco mesmo quando a resposta não usou treinamento nem ação', () => {
      openAdmin(adminReady({}));
      expect(screen.getByText('Prompt enviado')).toBeTruthy();
      expect(screen.queryByText(/não usou treinamentos/)).toBeNull();
    });

    it('avisa quando o prompt foi cortado', () => {
      openAdmin(adminReady({ prompt: { ...prompt, truncated: true } }));
      expect(screen.getByText(/Conteúdo cortado/)).toBeTruthy();
    });

    it('sem prompt gravado, explica em vez de mostrar vazio', () => {
      openAdmin(adminReady({ prompt: null }));
      expect(screen.getByText(/O prompt desta resposta não foi gravado/)).toBeTruthy();
      expect(screen.queryByText('Prompt de sistema')).toBeNull();
    });

    it('sem showPrompt (portal) não mostra o bloco nem se o campo vier na resposta', () => {
      open(adminReady({}));
      expect(screen.queryByText('Prompt enviado')).toBeNull();
      expect(screen.queryByText('Você é Ana, atendente.')).toBeNull();
    });

    it('rastro do portal (sem o campo prompt) não mostra o bloco', () => {
      open(ready({ tools: [] }));
      expect(screen.queryByText('Prompt enviado')).toBeNull();
    });
  });

  describe('resumo e motivo da busca vazia', () => {
    it('mostra as contagens de treinamentos e de ações', () => {
      open(
        ready({
          knowledge: [
            {
              trainingId: 't1',
              trainingName: 'Horário',
              removed: false,
              distance: 0.1,
              content: 'x',
              truncated: false,
            },
          ],
          tools: [
            {
              kind: 'api',
              name: 'a',
              outcome: 'ok',
              durationMs: 1,
              args: '{}',
              output: 'ok',
              detail: null,
              truncated: false,
            },
            {
              kind: 'api',
              name: 'b',
              outcome: 'ok',
              durationMs: 1,
              args: '{}',
              output: 'ok',
              detail: null,
              truncated: false,
            },
          ],
        }),
      );
      const summary = screen.getByRole('region', { name: 'Resumo' });
      expect(within(summary).getByText('1')).toBeTruthy();
      expect(within(summary).getByText('2')).toBeTruthy();
    });

    it.each([
      [{ limit: 0.6, nearest: 0.68, empty: 'ABOVE_LIMIT' }, /próximo o bastante.*32%.*40%/],
      [{ limit: 0.6, nearest: null, empty: 'NONE_INDEXED' }, /ainda não tem treinamento indexado/],
      [{ limit: 0.6, nearest: null, empty: 'FAILED' }, /A busca nos treinamentos falhou/],
      [{ limit: 0.6, nearest: null, empty: 'NO_TEXT' }, /Não havia texto/],
    ] as const)('explica o motivo (%j)', (lookup, text) => {
      open(ready({ lookup: { ...lookup } }));
      const summary = screen.getByRole('region', { name: 'Resumo' });
      expect(within(summary).getByText(text)).toBeTruthy();
    });

    it('com treinamento usado não mostra motivo de vazio', () => {
      open(
        ready({
          knowledge: [
            {
              trainingId: 't1',
              trainingName: 'Horário',
              removed: false,
              distance: 0.1,
              content: 'x',
              truncated: false,
            },
          ],
          lookup: { limit: 0.6, nearest: 0.1, empty: null },
        }),
      );
      expect(screen.queryByText(/próximo o bastante/)).toBeNull();
    });

    it('resposta anterior ao recurso (sem lookup) abre sem motivo e sem erro', () => {
      open(ready({ lookup: null }));
      expect(screen.queryByText(/não tem treinamento indexado/)).toBeNull();
      expect(
        screen.getByText('Esta resposta não usou treinamentos nem executou ações.'),
      ).toBeTruthy();
    });
  });

  describe('copiar blocos', () => {
    afterEach(() => vi.unstubAllGlobals());
    const withTool = () =>
      ready({
        tools: [
          {
            kind: 'api',
            name: 'consultar',
            outcome: 'ok',
            durationMs: 1,
            args: '{"a":1}',
            output: 'retorno bruto',
            detail: null,
            truncated: false,
          },
        ],
      });
    const stubClipboard = (clipboard: unknown) => vi.stubGlobal('navigator', { clipboard });

    it('copia o texto do bloco, com o nome do bloco no botão, e confirma', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      stubClipboard({ writeText });
      open(withTool());

      fireEvent.click(screen.getByRole('button', { name: 'Copiar: Retorno' }));

      expect(writeText).toHaveBeenCalledWith('retorno bruto');
      expect(await screen.findByText('Copiado', { selector: 'button' })).toBeTruthy();
    });

    it('área de transferência negada não quebra a janela nem confirma', async () => {
      stubClipboard({ writeText: vi.fn().mockRejectedValue(new Error('negado')) });
      open(withTool());

      fireEvent.click(screen.getByRole('button', { name: 'Copiar: Argumentos' }));

      expect(await screen.findByText('consultar')).toBeTruthy();
      expect(screen.queryByText('Copiado')).toBeNull();
    });

    it('sem navigator.clipboard (iframe sem contexto seguro) o clique não quebra', async () => {
      stubClipboard(undefined);
      open(withTool());

      fireEvent.click(screen.getByRole('button', { name: 'Copiar: Retorno' }));

      expect(await screen.findByText('consultar')).toBeTruthy();
      expect(screen.queryByText('Copiado')).toBeNull();
    });

    it('copia também o prompt de sistema no backoffice', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      stubClipboard({ writeText });
      render(
        <ResponseTraceModal
          labels={ADMIN_TRACE_LABELS}
          state={{
            status: 'ready',
            trace: {
              messageId: 'm1',
              recorded: true,
              knowledge: [],
              tools: [],
              lookup: null,
              usage: null,
              prompt: {
                system: 'Você é Ana.',
                truncated: false,
                model: 'm',
                maxTokens: 1,
                historyMessages: 0,
                tools: [],
              },
            },
          }}
          onClose={vi.fn()}
          showPrompt
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Copiar: Prompt de sistema' }));

      expect(writeText).toHaveBeenCalledWith('Você é Ana.');
    });
  });

  describe('consumo (só backoffice)', () => {
    const usage = {
      model: 'anthropic/claude-haiku-5.5',
      promptTokens: 4651,
      completionTokens: 150,
      embeddingTokens: 9,
      estimatedCostUsd: 0.00054,
      reportedCostUsd: 0.00051,
    };
    const adminState = (over: Record<string, unknown>): TraceState => ({
      status: 'ready',
      trace: {
        messageId: 'm1',
        recorded: true,
        knowledge: [],
        tools: [],
        lookup: null,
        prompt: null,
        usage,
        rounds: null,
        ...over,
      } as AdminResponseTraceView,
    });
    const openAdmin = (state: TraceState) =>
      render(
        <ResponseTraceModal
          labels={ADMIN_TRACE_LABELS}
          state={state}
          onClose={vi.fn()}
          showPrompt
        />,
      );

    it('mostra os tokens, os custos e o modelo da resposta', () => {
      openAdmin(adminState({}));

      const section = screen.getByRole('region', { name: 'Consumo' });
      expect(within(section).getByText('anthropic/claude-haiku-5.5')).toBeTruthy();
      expect(within(section).getByText('4.651')).toBeTruthy();
      expect(within(section).getByText('150')).toBeTruthy();
      expect(within(section).getByText('9')).toBeTruthy();
      expect(within(section).getByText('US$ 0,00054')).toBeTruthy();
      expect(within(section).getByText('US$ 0,00051')).toBeTruthy();
    });

    it('custo muito pequeno não vira zero', () => {
      openAdmin(adminState({ usage: { ...usage, estimatedCostUsd: 0.0000032 } }));

      const section = screen.getByRole('region', { name: 'Consumo' });
      expect(within(section).getByText('US$ 0,0000032')).toBeTruthy();
    });

    it('sem custo reportado mostra só o estimado', () => {
      openAdmin(adminState({ usage: { ...usage, reportedCostUsd: null } }));

      const section = screen.getByRole('region', { name: 'Consumo' });
      expect(within(section).getByText('US$ 0,00054')).toBeTruthy();
      expect(within(section).queryByText('Custo reportado pelo OpenRouter')).toBeNull();
    });

    it('sem uso gravado explica em vez de mostrar zeros', () => {
      openAdmin(adminState({ usage: null }));

      const section = screen.getByRole('region', { name: 'Consumo' });
      expect(within(section).getByText(/consumo desta resposta não está disponível/)).toBeTruthy();
      expect(within(section).queryByText('Tokens de entrada')).toBeNull();
    });

    it('sem showPrompt (portal) não mostra a seção nem se o campo vier na resposta', () => {
      open(adminState({}));

      expect(screen.queryByRole('region', { name: 'Consumo' })).toBeNull();
      expect(screen.queryByText('anthropic/claude-haiku-5.5')).toBeNull();
      expect(screen.queryByText('4.651')).toBeNull();
    });

    it('rastro do portal (sem o campo usage) não mostra a seção mesmo com showPrompt', () => {
      openAdmin(ready({}));

      expect(screen.queryByRole('region', { name: 'Consumo' })).toBeNull();
    });
  });
});

describe('chamadas ao modelo (só backoffice)', () => {
  const rounds = [
    {
      step: 'first',
      finishReason: 'tool_calls',
      promptTokens: 4651,
      completionTokens: 40,
      durationMs: 1200,
      toolCalls: 1,
    },
    {
      step: 'tool_followup',
      finishReason: 'length',
      promptTokens: 4800,
      completionTokens: 500,
      durationMs: 3400,
      toolCalls: 0,
    },
  ];
  const state = (over: Record<string, unknown>): TraceState => ({
    status: 'ready',
    trace: {
      messageId: 'm1',
      recorded: true,
      knowledge: [],
      tools: [],
      lookup: null,
      prompt: null,
      usage: null,
      rounds,
      ...over,
    } as AdminResponseTraceView,
  });

  it('lista cada chamada com etapa, encerramento, tokens e duração', () => {
    render(
      <ResponseTraceModal
        labels={ADMIN_TRACE_LABELS}
        state={state({})}
        onClose={vi.fn()}
        showPrompt
      />,
    );

    const section = screen.getByRole('region', { name: 'Chamadas ao modelo' });
    expect(within(section).getByText('Primeira chamada')).toBeTruthy();
    expect(within(section).getByText('Depois das ferramentas')).toBeTruthy();
    expect(within(section).getByText('length')).toBeTruthy();
    expect(within(section).getByText('4.651')).toBeTruthy();
    expect(within(section).getByText('3,4 s')).toBeTruthy();
  });

  it('resposta anterior ao recurso explica em vez de mostrar tabela', () => {
    render(
      <ResponseTraceModal
        labels={ADMIN_TRACE_LABELS}
        state={state({ rounds: null })}
        onClose={vi.fn()}
        showPrompt
      />,
    );

    const section = screen.getByRole('region', { name: 'Chamadas ao modelo' });
    expect(within(section).getByText(/não foram gravadas/)).toBeTruthy();
    expect(within(section).queryByRole('table')).toBeNull();
  });

  it('o portal não desenha a seção, mesmo que o campo venha na resposta', () => {
    render(<ResponseTraceModal labels={ADMIN_TRACE_LABELS} state={state({})} onClose={vi.fn()} />);

    expect(screen.queryByRole('region', { name: 'Chamadas ao modelo' })).toBeNull();
  });
});

describe('abrir o conteúdo de uma chamada (só backoffice)', () => {
  afterEach(cleanup);
  const rounds = [
    {
      step: 'first',
      finishReason: 'stop',
      promptTokens: 10,
      completionTokens: 5,
      durationMs: 300,
      toolCalls: 0,
      callIndex: 0,
    },
    {
      step: 'retry',
      finishReason: 'error',
      promptTokens: 0,
      completionTokens: 0,
      durationMs: 100,
      toolCalls: 0,
    },
  ];
  const state: TraceState = {
    status: 'ready',
    trace: {
      messageId: 'm1',
      recorded: true,
      knowledge: [],
      tools: [],
      lookup: null,
      prompt: null,
      usage: null,
      rounds,
    } as unknown as AdminResponseTraceView,
  };
  const payload = {
    expired: false,
    truncated: false,
    errorKind: null,
    request: { model: 'modelo-x' },
    response: { content: 'oi' },
  };

  it('clicar na linha abre o modal com a request, lida pela posição da chamada', async () => {
    const loadCall = vi.fn().mockResolvedValue(payload);
    render(
      <ResponseTraceModal
        labels={ADMIN_TRACE_LABELS}
        state={state}
        onClose={vi.fn()}
        showPrompt
        loadCall={loadCall}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Ver request e response: 1/ }));

    expect(await screen.findByText(/"model": "modelo-x"/)).toBeTruthy();
    expect(loadCall).toHaveBeenCalledWith(0);
  });

  it('linha sem conteúdo gravado (sem callIndex) não é clicável', () => {
    render(
      <ResponseTraceModal
        labels={ADMIN_TRACE_LABELS}
        state={state}
        onClose={vi.fn()}
        showPrompt
        loadCall={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /Ver request e response: 2/ })).toBeNull();
  });

  it('Esc com a chamada aberta fecha só ela; outro Esc fecha o rastro', async () => {
    const onClose = vi.fn();
    render(
      <ResponseTraceModal
        labels={ADMIN_TRACE_LABELS}
        state={state}
        onClose={onClose}
        showPrompt
        loadCall={vi.fn().mockResolvedValue(payload)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Ver request e response: 1/ }));
    await screen.findByText(/"model": "modelo-x"/);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText(/"model": "modelo-x"/)).toBeNull();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('sem loadCall (portal ou sem leitura), nenhuma linha é clicável', () => {
    render(
      <ResponseTraceModal labels={ADMIN_TRACE_LABELS} state={state} onClose={vi.fn()} showPrompt />,
    );

    expect(screen.queryByRole('button', { name: /Ver request e response/ })).toBeNull();
  });
});
