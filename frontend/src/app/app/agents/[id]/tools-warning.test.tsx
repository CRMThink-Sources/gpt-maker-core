import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n';
import { ToolsWarning } from './tools-warning';

afterEach(cleanup);

const renderWarning = (warning: { activeIntentions: number } | null) =>
  render(
    <I18nProvider>
      <ToolsWarning warning={warning} />
    </I18nProvider>,
  );

describe('Aviso de modelo sem ferramentas', () => {
  it('avisa que as intenções não serão executadas e quantas são', () => {
    renderWarning({ activeIntentions: 3 });
    expect(screen.getByText(/3 intenção\(ões\) ativa\(s\)/)).toBeTruthy();
    expect(screen.getByText(/não executa intenções/)).toBeTruthy();
  });

  it('não mostra nada quando o servidor não manda o aviso', () => {
    const { container } = renderWarning(null);
    expect(container.textContent).toBe('');
  });
});
