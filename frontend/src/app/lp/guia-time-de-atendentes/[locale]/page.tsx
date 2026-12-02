import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TeamGuideLanding } from '@/components/team-guide/team-guide-landing';
import { teamGuideMetadata } from '@/components/team-guide/team-guide-metadata';
import { landingLocaleFromParam } from '@/lib/landing';

// Só `en` e `es` existem aqui; qualquer outro valor (inclusive `pt-BR`) responde 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ locale: 'en' }, { locale: 'es' }];
}

export async function generateMetadata({
  params,
}: PageProps<'/lp/guia-time-de-atendentes/[locale]'>): Promise<Metadata> {
  const locale = landingLocaleFromParam((await params).locale);
  if (!locale) notFound();
  return teamGuideMetadata(locale);
}

export default async function TeamGuideLocalePage({
  params,
}: PageProps<'/lp/guia-time-de-atendentes/[locale]'>) {
  const locale = landingLocaleFromParam((await params).locale);
  if (!locale) notFound();
  return <TeamGuideLanding locale={locale} />;
}
