'use client';

import { useEffect, useRef, useState } from 'react';

export interface CopyTextLabels {
  /** Já com os números, ex.: "412 de 1028 caracteres". */
  count: string;
  copy: string;
  copied: string;
  copyFailed: string;
}

type State = 'idle' | 'copied' | 'failed';

/** Tempo que o rótulo "Copiado" fica na tela antes de voltar ao normal. */
const RESET_MS = 2000;

/**
 * Texto pronto com contador de caracteres e botão de copiar (spec agent-team-guide, "Modelos de
 * treinamento para copiar"). Copia exatamente o texto exibido; se o navegador recusar o acesso à
 * área de transferência, o botão pede para selecionar e copiar à mão.
 */
export function CopyText({
  title,
  text,
  labels,
  highlight = false,
}: {
  title: string;
  text: string;
  labels: CopyTextLabels;
  highlight?: boolean;
}) {
  const [state, setState] = useState<State>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), RESET_MS);
  }

  const label =
    state === 'copied' ? labels.copied : state === 'failed' ? labels.copyFailed : labels.copy;

  return (
    <div
      className={`flex flex-col gap-3 rounded-xl border p-4 ${
        highlight ? 'border-amber-300 bg-amber-50' : 'border-zinc-200 bg-white'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-zinc-900">{title}</h3>
        <span className="text-xs whitespace-nowrap text-zinc-500">{labels.count}</span>
      </div>
      <p className="flex-1 text-sm whitespace-pre-line text-zinc-700">{text}</p>
      <button
        type="button"
        onClick={copy}
        className="inline-flex h-10 items-center self-start rounded-lg border border-brand-600 px-4 text-sm font-medium text-brand-700 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
      >
        {label}
      </button>
    </div>
  );
}
