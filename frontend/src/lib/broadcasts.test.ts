import { describe, expect, it } from 'vitest';
import {
  createBroadcastBody,
  describeFilter,
  EMPTY_FILTER_FORM,
  EMPTY_MESSAGES,
  hasAdvancedCriteria,
  isFilterEmpty,
  languageSummary,
  QUICK_FILTERS,
  sendProblem,
  toAudienceFilter,
  TRIAL_NOT_ACTIVATED_FORM,
} from './broadcasts';

const linha = (id: string, locale: 'pt-BR' | 'en' | 'es' = 'pt-BR') => ({
  id,
  domain: `${id}.bitrix24.com.br`,
  tenantCode: id,
  locale,
  installedAt: '2026-12-01T10:00:00.000Z',
  subscriptionStatus: null,
});

describe('toAudienceFilter', () => {
  it('formulário vazio gera filtro vazio', () => {
    expect(toAudienceFilter(EMPTY_FILTER_FORM)).toEqual({});
    expect(isFilterEmpty(toAudienceFilter(EMPTY_FILTER_FORM))).toBe(true);
  });

  it('"instalou e não ativou o trial" pede trial não ativado com 1 dia de corte', () => {
    expect(toAudienceFilter(TRIAL_NOT_ACTIVATED_FORM)).toEqual({
      trialNotActivated: true,
      installedAtLeastDays: 1,
    });
  });

  it('só leva o que foi marcado ou preenchido', () => {
    expect(
      toAudienceFilter({
        ...EMPTY_FILTER_FORM,
        subscriptionStatus: ['past_due', 'trial_expired'],
        zeroBalance: true,
        noActiveAgent: true,
        noMessagesForDays: ' 30 ',
        locales: ['en'],
      }),
    ).toEqual({
      subscriptionStatus: ['past_due', 'trial_expired'],
      zeroBalance: true,
      noActiveAgent: true,
      noMessagesForDays: 30,
      locales: ['en'],
    });
  });

  it('zero dia de instalação vale; zero dia sem mensagens e texto inválido são ignorados', () => {
    expect(toAudienceFilter({ ...EMPTY_FILTER_FORM, installedAtLeastDays: '0' })).toEqual({
      installedAtLeastDays: 0,
    });
    expect(toAudienceFilter({ ...EMPTY_FILTER_FORM, noMessagesForDays: '0' })).toEqual({});
    expect(toAudienceFilter({ ...EMPTY_FILTER_FORM, installedAtLeastDays: 'abc' })).toEqual({});
    expect(toAudienceFilter({ ...EMPTY_FILTER_FORM, installedAtLeastDays: '-1' })).toEqual({});
  });
});

describe('describeFilter', () => {
  it('descreve os critérios em frases', () => {
    expect(
      describeFilter({ trialNotActivated: true, installedAtLeastDays: 1, locales: ['en', 'es'] }),
    ).toEqual(['Trial não ativado', 'Instalado há pelo menos 1 dia', 'Idioma: Inglês, Espanhol']);
  });

  it('sem filtro (seleção manual): nenhuma frase', () => {
    expect(describeFilter(null)).toEqual([]);
  });
});

describe('languageSummary', () => {
  it('conta por idioma e separa quem cai no texto em português', () => {
    const rows = [linha('a'), linha('b', 'en'), linha('c', 'en'), linha('d', 'es')];

    expect(languageSummary(rows, { ...EMPTY_MESSAGES, 'pt-BR': 'Olá', en: 'Hello' })).toEqual({
      total: 4,
      byLocale: { 'pt-BR': 1, en: 2, es: 1 },
      withoutTranslation: 1,
    });
  });

  it('texto só com espaços não conta como tradução', () => {
    const resumo = languageSummary([linha('a', 'es')], {
      'pt-BR': 'Olá',
      en: '',
      es: '   ',
    });
    expect(resumo.withoutTranslation).toBe(1);
  });
});

describe('sendProblem', () => {
  const ok = { title: 'Ativar o trial', messages: { ...EMPTY_MESSAGES, 'pt-BR': 'Olá' } };

  it('liberado com título, texto em português e ao menos um portal', () => {
    expect(sendProblem({ ...ok, selectedCount: 1 })).toBeNull();
  });

  it.each([
    ['sem título', { ...ok, title: '  ', selectedCount: 1 }, 'título'],
    ['sem português', { ...ok, messages: EMPTY_MESSAGES, selectedCount: 1 }, 'português'],
    ['sem portais', { ...ok, selectedCount: 0 }, 'ao menos um portal'],
    ['portais demais', { ...ok, selectedCount: 501 }, '500'],
    [
      'texto longo em inglês',
      { ...ok, messages: { ...ok.messages, en: 'a'.repeat(1001) }, selectedCount: 1 },
      'inglês',
    ],
  ])('bloqueia %s', (_nome, input, trecho) => {
    expect(sendProblem(input)).toContain(trecho);
  });
});

describe('createBroadcastBody', () => {
  const base = {
    idempotencyKey: '11111111-1111-4111-8111-111111111111',
    title: ' Ativar o trial ',
    messages: { 'pt-BR': ' Ative o seu trial. ', en: '  ', es: 'Active su prueba.' },
    selected: [linha('a'), linha('b')],
  };

  it('seleção vinda de filtro leva o modo e o filtro de partida', () => {
    expect(createBroadcastBody({ ...base, filter: { trialNotActivated: true } })).toEqual({
      idempotencyKey: base.idempotencyKey,
      title: 'Ativar o trial',
      messages: { 'pt-BR': 'Ative o seu trial.', en: undefined, es: 'Active su prueba.' },
      tenantIds: ['a', 'b'],
      audienceMode: 'FILTER',
      audienceFilter: { trialNotActivated: true },
    });
  });

  it('seleção manual não leva filtro', () => {
    const body = createBroadcastBody({ ...base, filter: null });
    expect(body.audienceMode).toBe('MANUAL');
    expect(body).not.toHaveProperty('audienceFilter');
  });
});

describe('QUICK_FILTERS', () => {
  const quick = (id: string) => QUICK_FILTERS.find((item) => item.id === id)!;

  it('o atalho do trial liga trial não ativado com 1 dia de corte e desliga limpando o corte', () => {
    const on = quick('trial').toggle(EMPTY_FILTER_FORM);
    expect(on).toEqual(TRIAL_NOT_ACTIVATED_FORM);
    expect(quick('trial').isOn(on)).toBe(true);
    expect(quick('trial').toggle(on)).toEqual(EMPTY_FILTER_FORM);
  });

  it('o atalho do trial respeita um corte de dias já digitado', () => {
    const form = { ...EMPTY_FILTER_FORM, installedAtLeastDays: '7' };
    const on = quick('trial').toggle(form);
    expect(on.installedAtLeastDays).toBe('7');
    expect(quick('trial').toggle(on).installedAtLeastDays).toBe('7');
  });

  it('pagamento pendente mexe só nesse status e preserva os outros', () => {
    const form = { ...EMPTY_FILTER_FORM, subscriptionStatus: ['cancelled' as const] };
    const on = quick('pastDue').toggle(form);
    expect(on.subscriptionStatus).toEqual(['cancelled', 'past_due']);
    expect(quick('pastDue').toggle(on).subscriptionStatus).toEqual(['cancelled']);
  });

  it.each([
    ['zeroBalance', { zeroBalance: true }],
    ['noAgent', { noActiveAgent: true }],
    ['idle', { noMessagesForDays: 30 }],
  ])('o atalho %s liga e desliga', (id, filter) => {
    const on = quick(id).toggle(EMPTY_FILTER_FORM);
    expect(toAudienceFilter(on)).toEqual(filter);
    expect(quick(id).isOn(on)).toBe(true);
    expect(quick(id).toggle(on)).toEqual(EMPTY_FILTER_FORM);
  });
});

describe('hasAdvancedCriteria', () => {
  it('só critérios que nenhum atalho mostra contam como avançados', () => {
    expect(hasAdvancedCriteria(TRIAL_NOT_ACTIVATED_FORM)).toBe(false);
    expect(hasAdvancedCriteria({ ...EMPTY_FILTER_FORM, installedAtLeastDays: '7' })).toBe(true);
    expect(hasAdvancedCriteria({ ...EMPTY_FILTER_FORM, locales: ['en'] })).toBe(true);
    expect(hasAdvancedCriteria({ ...EMPTY_FILTER_FORM, subscriptionStatus: ['active'] })).toBe(
      true,
    );
    expect(hasAdvancedCriteria({ ...EMPTY_FILTER_FORM, noMessagesForDays: '60' })).toBe(true);
    expect(hasAdvancedCriteria({ ...EMPTY_FILTER_FORM, noMessagesForDays: '30' })).toBe(false);
  });
});
