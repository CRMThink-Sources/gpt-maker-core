'use client';

import Link from 'next/link';
import { Card } from '@/components/ui';
import { useT } from '@/i18n';
import { TEAM_GUIDE_APP_PATH } from '@/lib/landing';
import { TEAM_GUIDE_HINT_MIN_TRAININGS } from './content';
import { useDismissed } from './use-dismissed';

/** Chave do aviso dispensado, por agente (spec agent-team-guide, "Entrada pela tela de treinamento"). */
export function hintDismissedKey(agentId: string): string {
  return `teamGuideHint:dismissed:${agentId}`;
}

/**
 * Aviso discreto na tela de treinamento: quando o agente já tem muitos treinamentos, sugere dividir o
 * atendimento em um time e leva ao guia. Dispensado, não volta naquele navegador para aquele agente.
 */
export function TeamGuideHint({
  agentId,
  trainingCount,
}: {
  agentId: string;
  trainingCount: number;
}) {
  const t = useT('teamGuide');
  const [dismissed, dismiss] = useDismissed(hintDismissedKey(agentId));

  if (dismissed || trainingCount < TEAM_GUIDE_HINT_MIN_TRAININGS) return null;

  return (
    <Card className="mb-6 flex flex-wrap items-start justify-between gap-3 p-4">
      <div className="min-w-0 text-sm">
        <p className="font-medium text-zinc-900">{t('hint.title')}</p>
        <p className="mt-0.5 text-zinc-600">
          {t('hint.text')}{' '}
          <Link href={TEAM_GUIDE_APP_PATH} className="font-medium text-brand-700 hover:underline">
            {t('hint.link')}
          </Link>
        </p>
      </div>
      <button
        type="button"
        onClick={dismiss}
        className="rounded-lg px-2.5 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
      >
        {t('hint.dismiss')}
      </button>
    </Card>
  );
}
