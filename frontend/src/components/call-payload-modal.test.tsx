import type { CallPayloadView } from '@gptmaker/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CallPayloadModal } from './call-payload-modal';
import { ADMIN_TRACE_LABELS } from './response-trace-modal';

afterEach(cleanup);

const ready = (over: Partial<CallPayloadView> = {}): CallPayloadView => ({
  expired: false,
  truncated: false,
  errorKind: null,
  request: { model: 'anthropic/claude-haiku-4.5', messages: [{ role: 'user', content: 'Olá' }] },
  response: { content: 'Tudo bem?', finishReason: 'stop' },
  ...over,
});

const open = (load: () => Promise<CallPayloadView>, onClose = vi.fn()) =>
  render(
    <CallPayloadModal labels={ADMIN_TRACE_LABELS} callIndex={1} load={load} onClose={onClose} />,
  );

describe('modal da chamada ao modelo', () => {
  it('abre na request, em JSON indentado, e a aba Response mostra o que o modelo devolveu', async () => {
    const load = vi.fn().mockResolvedValue(ready());
    open(load);

    expect(await screen.findByText(/"model": "anthropic\/claude-haiku-4.5"/)).toBeTruthy();
    expect(load).toHaveBeenCalledWith(1);
    expect(screen.getByText('Chamada 2 ao modelo')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Response' }));
    expect(screen.getByText(/"content": "Tudo bem\?"/)).toBeTruthy();
    expect(screen.queryByText(/anthropic\/claude-haiku/)).toBeNull();
  });

  it('copia o JSON da aba aberta', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    open(vi.fn().mockResolvedValue(ready()));
    await screen.findByRole('tabpanel');

    fireEvent.click(screen.getByRole('button', { name: 'Copiar: Request' }));

    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(JSON.parse(writeText.mock.calls[0]![0] as string).model).toBe(
      'anthropic/claude-haiku-4.5',
    );
  });

  it('conteúdo expirado: explica, sem abas nem JSON', async () => {
    open(vi.fn().mockResolvedValue(ready({ expired: true, request: null, response: null })));

    expect(await screen.findByText(/expirou ou não foi gravado/)).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('truncado: avisa que parte foi cortada', async () => {
    open(vi.fn().mockResolvedValue(ready({ truncated: true })));

    expect(await screen.findByText(/foi cortada/)).toBeTruthy();
  });

  it('chamada que falhou: mostra o tipo do erro e diz que não há response', async () => {
    open(vi.fn().mockResolvedValue(ready({ errorKind: 'TIMEOUT', response: null })));

    expect(await screen.findByText('A chamada falhou no provedor: TIMEOUT.')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Response' }));
    expect(screen.getByText(/não chegou a ser respondida/)).toBeTruthy();
  });

  it('falha ao carregar: mostra o erro', async () => {
    open(vi.fn().mockRejectedValue(new Error('x')));

    expect(await screen.findByText(/Não foi possível carregar o conteúdo/)).toBeTruthy();
  });

  it('Esc fecha', async () => {
    const onClose = vi.fn();
    open(vi.fn().mockResolvedValue(ready()), onClose);
    await screen.findByRole('tabpanel');

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).toHaveBeenCalled();
  });
});
