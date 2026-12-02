import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopyText } from './copy-text';

const LABELS = {
  count: '31 de 1028 caracteres',
  copy: 'Copiar texto',
  copied: 'Copiado',
  copyFailed: 'Selecione e copie o texto',
};
const TEXT = 'Treinamento de Suporte.\nAlteração de data: [prazo].';

function setClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('CopyText', () => {
  it('mostra o título, o contador e o texto', () => {
    setClipboard(vi.fn().mockResolvedValue(undefined));
    render(<CopyText title="Treinamento do atendente de Suporte" text={TEXT} labels={LABELS} />);
    expect(screen.getByText('Treinamento do atendente de Suporte')).toBeTruthy();
    expect(screen.getByText('31 de 1028 caracteres')).toBeTruthy();
    expect(screen.getByText(/Alteração de data/)).toBeTruthy();
  });

  it('copia exatamente o texto exibido e mostra "Copiado" por instantes', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard(writeText);
    render(<CopyText title="Suporte" text={TEXT} labels={LABELS} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copiar texto' }));
    });

    expect(writeText).toHaveBeenCalledExactlyOnceWith(TEXT);
    expect(screen.getByRole('button', { name: 'Copiado' })).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole('button', { name: 'Copiar texto' })).toBeTruthy();
  });

  it('pede para selecionar e copiar à mão quando o navegador recusa', async () => {
    setClipboard(vi.fn().mockRejectedValue(new Error('negado')));
    render(<CopyText title="Suporte" text={TEXT} labels={LABELS} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copiar texto' }));
    });

    expect(screen.getByRole('button', { name: 'Selecione e copie o texto' })).toBeTruthy();
  });
});
