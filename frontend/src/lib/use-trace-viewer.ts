'use client';

import type { AdminResponseTraceView, ResponseTraceView } from '@gptmaker/contracts';
import { useCallback, useRef, useState } from 'react';
import type { TraceState } from '@/components/response-trace-modal';

/**
 * Estado da janela de rastro: `open(messageId)` carrega e mostra; `close` fecha. Respostas que
 * chegam depois de fechar ou de abrir outra resposta são descartadas.
 */
export function useTraceViewer(
  load: (messageId: string) => Promise<ResponseTraceView | AdminResponseTraceView>,
  failure: (error: unknown) => string,
) {
  const [state, setState] = useState<TraceState | null>(null);
  const current = useRef<string | null>(null);

  const open = useCallback(
    (messageId: string) => {
      current.current = messageId;
      setState({ status: 'loading' });
      load(messageId)
        .then((trace) => {
          if (current.current === messageId) setState({ status: 'ready', trace });
        })
        .catch((error: unknown) => {
          if (current.current === messageId) setState({ status: 'error', message: failure(error) });
        });
    },
    [load, failure],
  );

  const close = useCallback(() => {
    current.current = null;
    setState(null);
  }, []);

  return { state, open, close };
}
