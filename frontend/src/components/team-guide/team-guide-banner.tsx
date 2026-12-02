'use client';

import Link from 'next/link';
import { BookIcon, CloseIcon } from '@/components/icons';
import { buttonClass } from '@/components/ui';
import { useT } from '@/i18n';
import { TEAM_GUIDE_APP_PATH } from '@/lib/landing';
import { useDismissed } from './use-dismissed';

/** Chave do banner dispensado (spec agent-team-guide, "Banner na tela inicial"). */
export const BANNER_DISMISSED_KEY = 'teamGuideBanner:dismissed';

/**
 * Banner de destaque do guia na tela inicial de agentes. Dispensado, não volta naquele navegador.
 * Nasce oculto no servidor (ver `useDismissed`), então não pisca nem diverge na hidratação.
 */
export function TeamGuideBanner() {
  const t = useT('teamGuide');
  const [dismissed, dismiss] = useDismissed(BANNER_DISMISSED_KEY);

  if (dismissed) return null;

  return (
    <section
      aria-label={t('banner.title')}
      className="relative mb-6 flex flex-wrap items-center gap-4 rounded-xl bg-gradient-to-r from-brand-600 to-brand-700 p-5 pr-12 text-white shadow-sm"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white/15">
        <BookIcon className="size-5" />
      </span>
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-base font-semibold">{t('banner.title')}</p>
        <p className="mt-0.5 text-sm text-white/85">{t('banner.text')}</p>
      </div>
      <Link
        href={TEAM_GUIDE_APP_PATH}
        className={`${buttonClass('secondary', 'sm')} !border-transparent !bg-white !text-brand-700 hover:!bg-brand-50`}
      >
        {t('banner.button')}
      </Link>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t('banner.dismiss')}
        className="absolute top-3 right-3 rounded-lg p-1.5 text-white/80 hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
      >
        <CloseIcon className="size-4" />
      </button>
    </section>
  );
}
