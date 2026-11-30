'use client';

import type { ReactNode } from 'react';
import { LOCALES, isLocale, type Locale } from '@gptmaker/contracts';
import { LOCALE_LABELS } from '@/i18n/config';
import { useLocale, useT } from '@/i18n';

/** Bandeiras redondas (SVG inline, sem requisição extra dentro do iframe do Bitrix). */
const FLAGS: Record<Locale, ReactNode> = {
  'pt-BR': (
    <>
      <rect width="24" height="24" fill="#009C3B" />
      <path d="M12 4.5 21.5 12 12 19.5 2.5 12Z" fill="#FFDF00" />
      <circle cx="12" cy="12" r="4.2" fill="#002776" />
    </>
  ),
  en: (
    <>
      <rect width="24" height="24" fill="#fff" />
      <path
        d="M0 1.8h24M0 5.5h24M0 9.2h24M0 12.9h24M0 16.6h24M0 20.3h24"
        stroke="#B22234"
        strokeWidth="1.85"
      />
      <rect width="11" height="12.9" fill="#3C3B6E" />
    </>
  ),
  es: (
    <>
      <rect width="24" height="24" fill="#AA151B" />
      <rect y="6" width="24" height="12" fill="#F1BF00" />
    </>
  ),
};

/**
 * Seletor do idioma da interface por bandeiras (spec app-i18n, "Troca manual de idioma").
 * Cada bandeira é um botão com o nome do idioma; a atual fica com `aria-pressed`.
 */
export function LanguageFlags({ onChange }: { onChange?: (locale: Locale) => void }) {
  const t = useT('common');
  const { locale, setLocale } = useLocale();
  return (
    <div role="group" aria-label={t('language')} className="flex items-center gap-1.5">
      {LOCALES.map((value) => {
        const active = value === locale;
        return (
          <button
            key={value}
            type="button"
            title={LOCALE_LABELS[value]}
            aria-label={LOCALE_LABELS[value]}
            aria-pressed={active}
            onClick={() => {
              if (!isLocale(value)) return;
              setLocale(value);
              onChange?.(value);
            }}
            className={`size-6 overflow-hidden rounded-full ring-offset-1 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
              active ? 'ring-2 ring-brand-600' : 'opacity-60 ring-1 ring-zinc-200 hover:opacity-100'
            }`}
          >
            <svg viewBox="0 0 24 24" className="size-full" aria-hidden="true">
              {FLAGS[value]}
            </svg>
          </button>
        );
      })}
    </div>
  );
}
