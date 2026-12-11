import { describe, expect, it } from 'vitest';
import {
  createNotificationRuleSchema,
  extractPlaceholders,
  placeholderIssues,
  renderNotificationText,
} from './admin-notification-rules';

const valida = {
  type: 'INVOICE_DUE' as const,
  days: 5,
  messages: { 'pt-BR': 'Sua fatura vence em {{dias}} dias ({{data}}).' },
};

describe('createNotificationRuleSchema', () => {
  it('aceita só o texto em pt-BR e ativa por padrão', () => {
    const resultado = createNotificationRuleSchema.parse(valida);
    expect(resultado.enabled).toBe(true);
    expect(resultado.messages.en).toBeUndefined();
  });

  it('recusa sem o texto em pt-BR', () => {
    const resultado = createNotificationRuleSchema.safeParse({
      ...valida,
      messages: { en: 'Your invoice is due.' },
    });
    expect(resultado.success).toBe(false);
  });

  it('recusa marcador desconhecido indicando o idioma', () => {
    const resultado = createNotificationRuleSchema.safeParse({
      ...valida,
      messages: { 'pt-BR': 'ok', es: 'Hola {{foo}}' },
    });
    expect(resultado.success).toBe(false);
    if (!resultado.success) {
      expect(resultado.error.issues[0]?.path).toEqual(['messages', 'es']);
      expect(resultado.error.issues[0]?.message).toContain('{{foo}}');
    }
  });

  it('recusa data e dias na ativação do trial', () => {
    const resultado = createNotificationRuleSchema.safeParse({
      type: 'TRIAL_ACTIVATION',
      days: 2,
      messages: { 'pt-BR': 'Ative em {{dias}} dias' },
    });
    expect(resultado.success).toBe(false);
  });

  it('vencimento exige ao menos 1 dia, mas a ativação do trial aceita 0', () => {
    expect(createNotificationRuleSchema.safeParse({ ...valida, days: 0 }).success).toBe(false);
    expect(
      createNotificationRuleSchema.safeParse({
        type: 'TRIAL_ACTIVATION',
        days: 0,
        messages: { 'pt-BR': 'Ative {{portal}}' },
      }).success,
    ).toBe(true);
  });

  it.each([-1, 1.5, 366])('recusa dias inválidos (%s)', (days) => {
    expect(createNotificationRuleSchema.safeParse({ ...valida, days }).success).toBe(false);
  });
});

describe('marcadores', () => {
  it('extrai sem repetir e tolera espaços', () => {
    expect(extractPlaceholders('{{dias}} e {{ data }} e {{dias}}')).toEqual(['dias', 'data']);
  });

  it('placeholderIssues serve à edição, com o tipo da regra salva', () => {
    expect(placeholderIssues('TRIAL_ACTIVATION', { 'pt-BR': '{{data}}' })).toEqual([
      { locale: 'pt-BR', name: 'data' },
    ]);
  });

  it('renderiza os valores e deixa vazio o que não tem valor', () => {
    expect(
      renderNotificationText('Vence em {{dias}} ({{data}}) {{x}}', { dias: '3', data: '1/1' }),
    ).toBe('Vence em 3 (1/1) ');
  });
});
