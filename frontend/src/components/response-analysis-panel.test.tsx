import type {
  ResponseAnalysisResult,
  ResponseAnalysisState,
  ResponseAnalysisView,
} from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/i18n/config';
import { ResponseAnalysisPanel } from './response-analysis-panel';

afterEach(cleanup);

const labels = MESSAGES['pt-BR'].chats.analysis;

const analysis = (over: Partial<ResponseAnalysisView> = {}): ResponseAnalysisView => ({
  id: 'a1',
  verdict: 'PROBLEM',
  summary: 'Provável falta de instrução para consultar o CRM.',
  findings: [
    {
      category: 'TOOL_NOT_CALLED',
      evidence: 'Nenhuma chamada a consultar_cliente.',
      suggestion: 'Cite a ferramenta na primeira regra.',
    },
  ],
  expectation: null,
  partial: false,
  truncated: false,
  creditsCharged: 5,
  createdAt: '2026-12-10T12:00:00Z',
  ...over,
});

const state = (over: Partial<ResponseAnalysisState> = {}): ResponseAnalysisState => ({
  available: true,
  credits: 5,
  items: [],
  ...over,
});

function setup(options: {
  state?: ResponseAnalysisState;
  run?: (expectation: string) => Promise<ResponseAnalysisResult>;
  loadError?: boolean;
}) {
  const load = vi.fn(() =>
    options.loadError ? Promise.reject(new Error('x')) : Promise.resolve(options.state ?? state()),
  );
  const run = vi.fn(
    options.run ?? (() => Promise.resolve({ analysis: analysis(), reused: false })),
  );
  render(
    <ResponseAnalysisPanel
      labels={labels}
      load={load}
      run={run}
      errorMessage={(e) => (e as Error).message}
    />,
  );
  return { load, run };
}

describe('ResponseAnalysisPanel', () => {
  it('mostra o custo antes de analisar e o aviso de privacidade', async () => {
    setup({});
    expect(await screen.findByText(/consome 5 crédito/)).toBeTruthy();
    expect(screen.getByText(/enviado a um provedor de IA/)).toBeTruthy();
  });

  it('preço zero: diz que não consome créditos', async () => {
    setup({ state: state({ credits: 0 }) });
    expect(await screen.findByText('Esta análise não consome créditos.')).toBeTruthy();
  });

  it('ambiente sem a análise: não desenha nada', async () => {
    const { load } = setup({ state: state({ available: false }) });
    await waitFor(() => expect(load).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Carregando…')).toBeNull());
    expect(screen.queryByRole('button', { name: /Analisar/ })).toBeNull();
    expect(screen.queryByText('Analisar com IA')).toBeNull();
  });

  it('falha ao carregar: avisa', async () => {
    setup({ loadError: true });
    expect(await screen.findByText(labels.loadFailed)).toBeTruthy();
  });

  it('analisa com a expectativa digitada e mostra veredito, achado e sugestão', async () => {
    const { run } = setup({});
    fireEvent.change(await screen.findByLabelText(/O que você esperava/), {
      target: { value: 'devia consultar o CRM' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Analisar esta resposta' }));

    expect(await screen.findByText('Problema encontrado')).toBeTruthy();
    expect(run).toHaveBeenCalledWith('devia consultar o CRM');
    expect(screen.getByText('Ferramenta não foi usada')).toBeTruthy();
    expect(screen.getByText('Cite a ferramenta na primeira regra.')).toBeTruthy();
    expect(screen.getByText('5 crédito(s) cobrado(s)')).toBeTruthy();
    // Só sugere: nada de aplicar.
    expect(screen.queryByRole('button', { name: /aplicar/i })).toBeNull();
  });

  it('análise repetida: avisa que não cobrou e não duplica o cartão', async () => {
    setup({
      state: state({ items: [analysis()] }),
      run: () => Promise.resolve({ analysis: analysis(), reused: true }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Analisar esta resposta' }));

    expect(await screen.findByText(/Nenhum crédito foi cobrado/)).toBeTruthy();
    expect(screen.getAllByText('Problema encontrado')).toHaveLength(1);
  });

  it('erro de crédito: mostra a mensagem e mantém o texto digitado', async () => {
    setup({ run: () => Promise.reject(new Error('Seus créditos acabaram.')) });
    const field = (await screen.findByLabelText(/O que você esperava/)) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'devia transferir' } });
    fireEvent.click(screen.getByRole('button', { name: 'Analisar esta resposta' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Seus créditos acabaram.');
    expect(field.value).toBe('devia transferir');
  });

  it('impede cliques repetidos enquanto analisa', async () => {
    let finish!: () => void;
    const { run } = setup({
      run: () =>
        new Promise((resolve) => {
          finish = () => resolve({ analysis: analysis(), reused: false });
        }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Analisar esta resposta' }));
    const busy = (await screen.findByRole('button', { name: /Analisando/ })) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    fireEvent.click(busy);
    expect(run).toHaveBeenCalledTimes(1);
    finish();
    expect(await screen.findByText('Problema encontrado')).toBeTruthy();
  });

  it('avisa análise parcial, conteúdo cortado e sem achados', async () => {
    setup({
      state: state({
        items: [analysis({ verdict: 'OK', findings: [], partial: true, truncated: true })],
      }),
    });
    expect(await screen.findByText('Nenhum problema encontrado')).toBeTruthy();
    expect(screen.getByText('Nenhum ponto de atenção.')).toBeTruthy();
    expect(screen.getByText(/não foram gravadas/)).toBeTruthy();
    expect(screen.getByText(/foi cortada antes da análise/)).toBeTruthy();
  });

  it('lista o que o cliente esperava em análises anteriores', async () => {
    setup({ state: state({ items: [analysis({ expectation: 'devia transferir' })] }) });
    expect(await screen.findByText('Você esperava: devia transferir')).toBeTruthy();
  });
});

describe('ResponseAnalysisPanel: recarga', () => {
  it('falha ao carregar: o botão tenta de novo', async () => {
    const load = vi
      .fn<() => Promise<ResponseAnalysisState>>()
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValueOnce(state());
    render(
      <ResponseAnalysisPanel
        labels={labels}
        load={load}
        run={vi.fn()}
        errorMessage={() => 'erro'}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByRole('button', { name: 'Analisar esta resposta' })).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('trocar o load descarta o resultado da análise que terminou depois', async () => {
    let finish!: () => void;
    const run = vi.fn(
      () =>
        new Promise<ResponseAnalysisResult>((resolve) => {
          finish = () => resolve({ analysis: analysis({ id: 'velha' }), reused: false });
        }),
    );
    const first = vi.fn(() => Promise.resolve(state()));
    const second = vi.fn(() =>
      Promise.resolve(state({ items: [analysis({ id: 'nova', summary: 'Outra resposta' })] })),
    );
    const view = (load: () => Promise<ResponseAnalysisState>) => (
      <ResponseAnalysisPanel labels={labels} load={load} run={run} errorMessage={() => 'erro'} />
    );
    const { rerender } = render(view(first));
    fireEvent.click(await screen.findByRole('button', { name: 'Analisar esta resposta' }));
    rerender(view(second));
    finish();

    expect(await screen.findByText('Outra resposta')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(1));
  });
});
