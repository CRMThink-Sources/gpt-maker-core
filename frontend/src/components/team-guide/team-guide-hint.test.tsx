import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/i18n';
import { TEAM_GUIDE_HINT_MIN_TRAININGS } from './content';
import { hintDismissedKey, TeamGuideHint } from './team-guide-hint';

function renderHint(agentId: string, trainingCount: number) {
  return render(
    <I18nProvider>
      <TeamGuideHint agentId={agentId} trainingCount={trainingCount} />
    </I18nProvider>,
  );
}

const LINK = 'Ver o guia: time de atendentes';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('TeamGuideHint', () => {
  it('base grande: mostra o aviso com o link do guia', async () => {
    renderHint('ag1', 25);
    const link = await screen.findByRole('link', { name: LINK });
    expect(link.getAttribute('href')).toBe('/app/guia/time-de-atendentes');
  });

  it('o limiar é de 20 treinamentos: com 19 não aparece e com 20 aparece', async () => {
    expect(TEAM_GUIDE_HINT_MIN_TRAININGS).toBe(20);
    // O aviso lê o armazenamento por `useSyncExternalStore` (sem efeito): já decidiu no 1º render.
    renderHint('ag1', 19);
    expect(screen.queryByRole('link', { name: LINK })).toBeNull();
    cleanup();

    renderHint('ag1', 20);
    expect(await screen.findByRole('link', { name: LINK })).toBeTruthy();
  });

  it('base pequena: nenhum aviso', () => {
    renderHint('ag1', 8);
    expect(screen.queryByRole('link', { name: LINK })).toBeNull();
  });

  it('dispensar esconde o aviso e ele não volta ao recarregar, só para esse agente', async () => {
    renderHint('ag1', 25);
    fireEvent.click(await screen.findByRole('button', { name: 'Dispensar aviso' }));
    expect(screen.queryByRole('link', { name: LINK })).toBeNull();
    expect(window.localStorage.getItem(hintDismissedKey('ag1'))).not.toBeNull();

    cleanup();
    renderHint('ag1', 25); // "recarrega" a página
    expect(screen.queryByRole('link', { name: LINK })).toBeNull();

    cleanup();
    renderHint('ag2', 25); // outro agente continua vendo
    expect(await screen.findByRole('link', { name: LINK })).toBeTruthy();
  });

  it('sem acesso ao armazenamento, o aviso ainda some ao dispensar (só nesta visita)', async () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error('armazenamento bloqueado');
    };
    try {
      renderHint('ag1', 25);
      fireEvent.click(await screen.findByRole('button', { name: 'Dispensar aviso' }));
      expect(screen.queryByRole('link', { name: LINK })).toBeNull();
    } finally {
      Storage.prototype.setItem = original;
    }
  });
});
