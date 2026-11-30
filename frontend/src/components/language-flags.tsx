'use client';

import { LOCALES, isLocale, type Locale } from '@gptmaker/contracts';
import { LOCALE_LABELS } from '@/i18n/config';
import { useLocale, useT } from '@/i18n';

/** Arquivos em `public/flags` (proporção 4:3), um por idioma. */
const FLAG_FILES: Record<Locale, string> = {
  'pt-BR': '/flags/br.svg',
  en: '/flags/us.svg',
  es: '/flags/es.svg',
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
            className={`h-4 w-[22px] overflow-hidden rounded transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
              active ? 'ring-2 ring-brand-600 ring-offset-1' : 'opacity-60 hover:opacity-100'
            }`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- SVG estático pequeno, sem otimização */}
            <img src={FLAG_FILES[value]} alt="" className="size-full object-cover" />
          </button>
        );
      })}
    </div>
  );
}
