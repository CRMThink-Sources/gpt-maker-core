import type { Metadata } from 'next';
import { LOCALES, type Locale } from '@gptmaker/contracts';
import { translatorFor } from '@/components/landing/landing-t';
import { teamGuideLandingPath } from '@/lib/landing';

/** Título/descrição no idioma da página, canonical da própria versão e `hreflang` das três (spec agent-team-guide). */
export function teamGuideMetadata(locale: Locale): Metadata {
  const t = translatorFor(locale, 'teamGuide');
  return {
    title: t('meta.title'),
    description: t('meta.description'),
    alternates: {
      canonical: teamGuideLandingPath(locale),
      languages: Object.fromEntries(LOCALES.map((l) => [l, teamGuideLandingPath(l)])),
    },
  };
}
