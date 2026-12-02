'use client';

import { useCallback, useState, useSyncExternalStore } from 'react';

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

function read(key: string): boolean {
  try {
    return window.localStorage.getItem(key) !== null;
  } catch {
    // Sem acesso ao armazenamento (modo privado, iframe restrito): conta como não dispensado.
    return false;
  }
}

/**
 * Estado "dispensado" guardado no `localStorage` sob `key`. No servidor e na hidratação vale
 * "dispensado" (o aviso nasce oculto), e só depois de montar lê o armazenamento: não pisca nem
 * diverge da renderização de servidor. Se o navegador não deixar gravar, some ao menos nesta visita.
 */
export function useDismissed(key: string): [dismissed: boolean, dismiss: () => void] {
  const stored = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => true,
  );
  const [hiddenNow, setHiddenNow] = useState(false);

  const dismiss = useCallback(() => {
    setHiddenNow(true);
    try {
      window.localStorage.setItem(key, '1');
    } catch {
      // Não foi possível guardar: o aviso pode voltar na próxima visita.
    }
    listeners.forEach((notify) => notify());
  }, [key]);

  return [stored || hiddenNow, dismiss];
}
