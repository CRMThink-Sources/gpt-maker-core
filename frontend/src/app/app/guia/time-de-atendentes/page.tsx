'use client';

import Link from 'next/link';
import { ArrowLeftIcon } from '@/components/icons';
import { TeamGuide } from '@/components/team-guide/team-guide';
import { useT } from '@/i18n';

/**
 * Guia "Time de Atendentes de IA" dentro do app (spec agent-team-guide). Conteúdo estático: não
 * chama o backend e vale para todos os papéis, inclusive somente leitura. Não tem item no menu:
 * chega-se por Ajuda, pela análise de alucinação e pelo aviso na tela de treinamento.
 */
export default function TeamGuidePage() {
  const t = useT('teamGuide');
  const tHelp = useT('help');

  return (
    <div className="mx-auto max-w-5xl">
      <Link
        href="/app/help"
        className="mb-3 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800"
      >
        <ArrowLeftIcon className="size-4" />
        {tHelp('title')}
      </Link>
      <TeamGuide t={t} variant="app" />
    </div>
  );
}
