import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GPTTHINK_MARKET_URL } from '@/lib/landing';
import BasePage, { metadata } from './page';
import LocalePage, { dynamicParams, generateMetadata, generateStaticParams } from './[locale]/page';

afterEach(cleanup);

const params = (locale: string) => ({ params: Promise.resolve({ locale }) }) as never;

describe('/lp/guia-time-de-atendentes/[locale]', () => {
  it('gera só en e es e não aceita outros segmentos', () => {
    expect(generateStaticParams()).toEqual([{ locale: 'en' }, { locale: 'es' }]);
    expect(dynamicParams).toBe(false);
  });

  it.each(['pt-BR', 'fr', ''])('"%s" responde 404', async (locale) => {
    await expect(LocalePage(params(locale))).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    });
    await expect(generateMetadata(params(locale))).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    });
  });

  it.each([
    ['en', '/lp/guia-time-de-atendentes/en'],
    ['es', '/lp/guia-time-de-atendentes/es'],
  ])('%s renderiza no idioma, com canonical e hreflang próprios', async (locale, path) => {
    const { container } = render(await LocalePage(params(locale)));
    expect(container.querySelector('[lang]')?.getAttribute('lang')).toBe(locale);

    const meta = await generateMetadata(params(locale));
    expect(meta.alternates?.canonical).toBe(path);
    expect(meta.alternates?.languages).toMatchObject({
      'pt-BR': '/lp/guia-time-de-atendentes',
      en: '/lp/guia-time-de-atendentes/en',
      es: '/lp/guia-time-de-atendentes/es',
    });
  });
});

describe('/lp/guia-time-de-atendentes', () => {
  it('renderiza em português, com `lang` e o seletor marcando a versão atual', () => {
    const { container } = render(<BasePage />);
    expect(container.querySelector('[lang]')?.getAttribute('lang')).toBe('pt-BR');
    expect(metadata.alternates?.canonical).toBe('/lp/guia-time-de-atendentes');

    const nav = screen.getByRole('navigation', { name: 'Idioma' });
    expect(nav.querySelector('[aria-current="page"]')?.getAttribute('href')).toBe(
      '/lp/guia-time-de-atendentes',
    );
    expect(Array.from(nav.querySelectorAll('a')).map((a) => a.getAttribute('href'))).toEqual([
      '/lp/guia-time-de-atendentes',
      '/lp/guia-time-de-atendentes/en',
      '/lp/guia-time-de-atendentes/es',
    ]);
  });

  it('tem Instalar no cabeçalho (curto, cabe em tela estreita) e a chamada final, ambos no Market', () => {
    const { container } = render(<BasePage />);
    const header = screen.getByRole('link', { name: 'Instalar' });
    const final = screen.getByRole('link', { name: 'Instalar o GPTThink' });
    expect(header.getAttribute('href')).toBe(GPTTHINK_MARKET_URL);
    expect(final.getAttribute('href')).toBe(GPTTHINK_MARKET_URL);
    expect(container.textContent).not.toMatch(/R\$|US\$|crédito|plano/i);
  });
});
