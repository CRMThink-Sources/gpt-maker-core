import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { LOCALE_STORAGE_KEY } from '@/i18n/config';
import TeamGuidePage from './page';

// A página não usa a sessão do app (é conteúdo estático); o mock garante que não dependa dela.
vi.mock('../../session-provider', () => ({
  useAppSession: () => {
    throw new Error('o guia não deve depender da sessão');
  },
}));

function renderPage() {
  return render(
    <I18nProvider>
      <TeamGuidePage />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('guia do time de atendentes no app (spec agent-team-guide)', () => {
  it('abre completo sem depender de permissão nem do backend', () => {
    renderPage();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Monte um time de Atendentes de IA' }),
    ).toBeTruthy();
    for (const name of ['Passo a passo', 'Modelos de treinamento', 'Dúvidas']) {
      expect(screen.getByRole('link', { name })).toBeTruthy();
    }
    expect(screen.getAllByRole('button', { name: 'Copiar texto' })).toHaveLength(3);
  });

  it('o índice leva a cada seção pela âncora', () => {
    const { container } = renderPage();
    const link = screen.getByRole('link', { name: 'Passo a passo' });
    expect(link.getAttribute('href')).toBe('#steps');
    expect(container.querySelector('#steps')).not.toBeNull();
  });

  it('volta para a Ajuda', () => {
    renderPage();
    expect(screen.getByRole('link', { name: 'Ajuda' }).getAttribute('href')).toBe('/app/help');
  });

  it('segue o idioma escolhido pelo usuário', async () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
    renderPage();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Build a team of AI Assistants' }),
    ).toBeTruthy();
  });
});
