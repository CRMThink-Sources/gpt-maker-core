import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LanguageFlags } from '@/components/language-flags';
import { I18nProvider } from '@/i18n';
import { LOCALE_STORAGE_KEY } from '@/i18n/config';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('LanguageFlags', () => {
  it('oferece os três idiomas, com o atual marcado', () => {
    render(
      <I18nProvider>
        <LanguageFlags />
      </I18nProvider>,
    );
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Português',
      'English',
      'Español',
    ]);
    expect(screen.getByRole('button', { name: 'Português' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'English' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  it('clicar na bandeira troca o idioma, avisa quem chamou e guarda a preferência', () => {
    const onChange = vi.fn();
    render(
      <I18nProvider>
        <LanguageFlags onChange={onChange} />
      </I18nProvider>,
    );
    expect(screen.getByRole('group', { name: 'Idioma' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('group', { name: 'Language' })).toBeTruthy();
    expect(onChange).toHaveBeenCalledWith('en');
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(screen.getByRole('button', { name: 'English' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });
});
