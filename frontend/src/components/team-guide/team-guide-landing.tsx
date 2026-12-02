import type { Locale } from '@gptmaker/contracts';
import { BUTTON, InstallLink, Wordmark } from '@/components/landing/gptthink-landing';
import { translatorFor } from '@/components/landing/landing-t';
import { LanguageSwitcher } from '@/components/landing/language-switcher';
import { landingPath, teamGuideLandingPath } from '@/lib/landing';
import { TeamGuide } from './team-guide';

/**
 * Guia "Time de Atendentes de IA" na LP pública (spec agent-team-guide): sem sessão, sem backend,
 * no idioma da URL e com a chamada para instalar no fim. Componente de servidor.
 */
export function TeamGuideLanding({ locale }: { locale: Locale }) {
  const t = translatorFor(locale, 'teamGuide');

  return (
    <div lang={locale} className="min-h-screen bg-white text-lp-ink">
      <header className="sticky top-0 z-10 border-b border-lp-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-4 sm:gap-3 sm:px-6">
          <a href={landingPath(locale)} aria-label={t('lp.back')}>
            <Wordmark />
          </a>
          <div className="flex items-center gap-2 sm:gap-3">
            <LanguageSwitcher
              current={locale}
              label={t('lp.language')}
              pathFor={teamGuideLandingPath}
            />
            <InstallLink className={BUTTON}>{t('lp.install')}</InstallLink>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <TeamGuide t={t} variant="lp" />

        <section className="mt-6 rounded-2xl bg-lp-wash px-4 py-12 text-center sm:px-6">
          <h2 className="font-lp-heading text-[28px] leading-9 font-bold tracking-[-0.025em] text-lp-ink sm:text-3xl">
            {t('cta.title')}
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-lp-muted">
            {t('cta.text')}
          </p>
          <InstallLink className={`${BUTTON} mt-7 !px-6 !py-3`}>{t('cta.button')}</InstallLink>
        </section>
      </main>

      <footer className="border-t border-lp-line">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-6 text-xs text-lp-muted sm:px-6">
          <Wordmark className="text-sm" />
          <a href={landingPath(locale)} className="font-semibold hover:text-lp-ink">
            {t('lp.back')}
          </a>
        </div>
      </footer>
    </div>
  );
}
