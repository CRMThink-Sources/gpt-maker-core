import { describe, expect, it } from 'vitest';
import { daysUntil, renderRuleMessage } from './rule-message';

const periodEnd = new Date('2026-12-01T12:00:00Z');
const messages = {
  'pt-BR': 'Vence em {{dias}} ({{data}}) - {{portal}}',
  en: 'Due in {{dias}} ({{data}}) - {{portal}}',
};

describe('renderRuleMessage', () => {
  it.each([
    ['pt-BR', 1, 'Vence em 1 dia (01/12/2026) - a.bitrix24.com'],
    ['pt-BR', 3, 'Vence em 3 dias (01/12/2026) - a.bitrix24.com'],
    ['en', 3, 'Due in 3 days (12/1/2026) - a.bitrix24.com'],
  ] as const)('renderiza em %s com %s dia(s)', (locale, daysLeft, esperado) => {
    expect(
      renderRuleMessage(messages, locale, { daysLeft, periodEnd, portal: 'a.bitrix24.com' }),
    ).toBe(esperado);
  });

  it('cai para pt-BR quando a regra não tem o idioma', () => {
    expect(renderRuleMessage(messages, 'es', { daysLeft: 2, periodEnd, portal: 'p' })).toBe(
      'Vence em 2 dias (01/12/2026) - p',
    );
  });

  it('formata dias e data do espanhol quando existe texto em es', () => {
    const texto = renderRuleMessage({ 'pt-BR': 'x', es: '{{dias}} {{data}}' }, 'es', {
      daysLeft: 1,
      periodEnd,
      portal: 'p',
    });
    expect(texto).toBe('1 día 1/12/2026');
  });

  it('deixa dias e data vazios na ativação do trial', () => {
    expect(
      renderRuleMessage({ 'pt-BR': 'Ative {{portal}}{{dias}}' }, 'pt-BR', { portal: 'p' }),
    ).toBe('Ative p');
  });
});

describe('daysUntil', () => {
  it('arredonda para cima e não passa de zero', () => {
    const now = new Date('2026-11-28T13:00:00Z');
    expect(daysUntil(periodEnd, now)).toBe(3);
    expect(daysUntil(periodEnd, new Date('2026-12-05T00:00:00Z'))).toBe(0);
  });
});
