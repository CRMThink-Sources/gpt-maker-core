'use client';

import Link from 'next/link';
import { useState, useSyncExternalStore } from 'react';
import { Card } from '@/components/ui';
import { useT } from '@/i18n';
import { TEAM_GUIDE_APP_PATH } from '@/lib/landing';
import { TEAM_GUIDE_HINT_MIN_TRAININGS } from './content';

/** Chave do aviso dispensado, por agente (spec agent-team-guide, "Entrada pela tela de treinamento"). */
export function hintDismissedKey(agentId: string): string {
  return `teamGuideHint:dismissed:${agentId}`;
}

// O `localStorage` é a fonte da verdade; `storage` cobre outra aba e `listeners`, esta aba.
const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener('storage', onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onChange);
  };
}

function wasDismissed(agentId: string): boolean {
  try {
    return window.localStorage.getItem(hintDismissedKey(agentId)) !== null;
  } catch {
    // Sem acesso ao armazenamento (modo privado, iframe restrito): conta como não dispensado.
    return false;
  }
}

/**
 * Aviso discreto na tela de treinamento: quando o agente já tem muitos treinamentos, sugere dividir o
 * atendimento em um time e leva ao guia. Dispensado, não volta naquele navegador para aquele agente.
 * No servidor e na hidratação o aviso fica oculto (o snapshot de servidor diz "dispensado"), e só
 * depois de montar ele lê o `localStorage`: não pisca nem diverge da renderização de servidor.
 */
export function TeamGuideHint({
  agentId,
  trainingCount,
}: {
  agentId: string;
  trainingCount: number;
}) {
  const t = useT('teamGuide');
  const dismissed = useSyncExternalStore(
    subscribe,
    () => wasDismissed(agentId),
    () => true,
  );
  // Se o navegador não deixar gravar, o aviso ao menos some nesta visita.
  const [hiddenNow, setHiddenNow] = useState(false);

  if (dismissed || hiddenNow || trainingCount < TEAM_GUIDE_HINT_MIN_TRAININGS) return null;

  function dismiss() {
    setHiddenNow(true);
    try {
      window.localStorage.setItem(hintDismissedKey(agentId), '1');
    } catch {
      // Não foi possível guardar: o aviso pode voltar na próxima visita.
    }
    listeners.forEach((notify) => notify());
  }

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
