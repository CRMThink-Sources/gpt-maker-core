import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCALES } from '@gptmaker/contracts';
import { createT } from '@/i18n';
import { translatorFor } from '@/components/landing/landing-t';
import { SECTION_IDS, STEP_IDS, STEPS_WITH_NOTE } from './content';
import { TeamGuide } from './team-guide';

afterEach(cleanup);

describe('TeamGuide', () => {
  it.each(LOCALES)('%s: mostra as seções do índice na ordem da página', (locale) => {
    const { container } = render(<TeamGuide t={createT(locale, 'teamGuide')} variant="app" />);

    const ids = Array.from(container.querySelectorAll('section[id]')).map((el) => el.id);
    expect(ids).toEqual([...SECTION_IDS]);

    const nav = container.querySelector('nav') as HTMLElement;
    const hrefs = within(nav)
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(SECTION_IDS.map((id) => `#${id}`));
  });

  it.each(LOCALES)('%s: nenhuma chave de tradução vaza para a tela', (locale) => {
    // O tradutor de servidor devolve `landing.app.teamGuide.<chave>` quando falta a chave.
    const { container } = render(<TeamGuide t={translatorFor(locale, 'teamGuide')} variant="lp" />);
    expect(container.textContent).not.toContain('landing.app.teamGuide');
    expect(container.textContent).not.toMatch(/teamGuide\./);
  });

  it('o passo a passo tem um item por passo e só os passos com nota mostram o segundo parágrafo', () => {
    const t = createT('pt-BR', 'teamGuide');
    const { container } = render(<TeamGuide t={t} variant="app" />);

    const steps = container.querySelectorAll('#steps ol > li');
    expect(steps).toHaveLength(STEP_IDS.length);
    STEP_IDS.forEach((id, i) => {
      const paragraphs = steps[i]!.querySelectorAll('p');
      expect(paragraphs).toHaveLength(STEPS_WITH_NOTE.includes(id) ? 2 : 1);
    });
  });

  it('mostra um modelo de treinamento por área, com contador e botão de copiar', () => {
    render(<TeamGuide t={createT('pt-BR', 'teamGuide')} variant="app" />);
    expect(screen.getAllByRole('button', { name: 'Copiar texto' })).toHaveLength(3);
    expect(screen.getAllByText(/de 1028 caracteres/)).toHaveLength(3);
  });

  it('as perguntas frequentes são recolhíveis e ficam fechadas', () => {
    const { container } = render(<TeamGuide t={createT('en', 'teamGuide')} variant="lp" />);
    const details = container.querySelectorAll('#faq details');
    expect(details).toHaveLength(6);
    details.forEach((d) => expect((d as HTMLDetailsElement).open).toBe(false));
  });

  it.each([
    ['pt-BR', /R\$|crédito|plano/i],
    ['en', /US\$|\$\d|credit|plan/i],
    ['es', /US\$|\$\d|crédito|plan/i],
  ] as const)('%s: não mostra preço, plano nem valor de créditos', (locale, forbidden) => {
    const { container } = render(<TeamGuide t={createT(locale, 'teamGuide')} variant="lp" />);
    expect(container.textContent).not.toMatch(forbidden);
  });
});
