import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n';
import { BANNER_DISMISSED_KEY, TeamGuideBanner } from './team-guide-banner';

function renderBanner() {
  return render(
    <I18nProvider>
      <TeamGuideBanner />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('TeamGuideBanner', () => {
  it('mostra o chamado e o botão que leva ao guia', async () => {
    renderBanner();
    expect(await screen.findByText('Monte um time de atendentes de IA')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Abrir o guia' });
    expect(link.getAttribute('href')).toBe('/app/guia/time-de-atendentes');
  });

  it('fechar esconde o banner e ele não volta ao recarregar', async () => {
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Fechar banner' }));
    expect(screen.queryByRole('link', { name: 'Abrir o guia' })).toBeNull();
    expect(window.localStorage.getItem(BANNER_DISMISSED_KEY)).not.toBeNull();

    cleanup();
    renderBanner(); // "recarrega" a página
    expect(screen.queryByRole('link', { name: 'Abrir o guia' })).toBeNull();
  });

  it('sem acesso ao armazenamento, o banner ainda some ao fechar (só nesta visita)', async () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error('armazenamento bloqueado');
    };
    try {
      renderBanner();
      fireEvent.click(await screen.findByRole('button', { name: 'Fechar banner' }));
      expect(screen.queryByRole('link', { name: 'Abrir o guia' })).toBeNull();
    } finally {
      Storage.prototype.setItem = original;
    }
  });
});
