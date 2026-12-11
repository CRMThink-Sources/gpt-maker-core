import { describe, expect, it } from 'vitest';
import {
  EMPTY_RULE_FORM,
  describeRule,
  formFromRule,
  parseRuleForm,
  previewText,
  toUpdateInput,
} from './notification-rules';

const form = (over: Partial<typeof EMPTY_RULE_FORM> = {}) => ({
  ...EMPTY_RULE_FORM,
  days: '5',
  messages: { 'pt-BR': 'Vence em {{dias}}', en: '', es: '' },
  ...over,
});

describe('parseRuleForm', () => {
  it('converte os dias e descarta idiomas em branco', () => {
    const result = parseRuleForm(form());
    expect(result).toMatchObject({
      ok: true,
      value: { type: 'INVOICE_DUE', days: 5, enabled: true },
    });
    if (result.ok) expect(result.value.messages.en).toBeUndefined();
  });

  it.each(['', 'abc', '-1', '1.5'])('recusa dias inválidos (%j)', (days) => {
    expect(parseRuleForm(form({ days }))).toEqual({
      ok: false,
      errors: ['Informe os dias (número inteiro).'],
    });
  });

  it('recusa sem o texto em português', () => {
    const result = parseRuleForm(form({ messages: { 'pt-BR': ' ', en: 'x', es: '' } }));
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.errors).toContain('O texto em português é obrigatório');
  });

  it('recusa marcador que o tipo não aceita', () => {
    const result = parseRuleForm(
      form({ type: 'TRIAL_ACTIVATION', messages: { 'pt-BR': 'Faltam {{dias}}', en: '', es: '' } }),
    );
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.errors[0]).toContain('{{dias}}');
  });
});

describe('ajudantes', () => {
  it('descreve quando o aviso sai, no singular e no plural', () => {
    expect(describeRule('INVOICE_DUE', 1)).toBe('1 dia antes do fim do período');
    expect(describeRule('TRIAL_ACTIVATION', 3)).toBe('Instalado há 3 dias e sem trial ativado');
  });

  it('prévia usa valores de exemplo', () => {
    expect(previewText('Vence em {{dias}} ({{data}}) - {{portal}}')).toBe(
      'Vence em 3 dias (15/12/2026) - acme.bitrix24.com.br',
    );
  });

  it('formulário de edição traz os textos e o update não leva o tipo', () => {
    const edit = formFromRule({
      id: 'r1',
      type: 'INVOICE_DUE',
      days: 3,
      messages: { 'pt-BR': 'a', es: 'c' },
      enabled: false,
      createdBy: 'op',
      createdAt: '',
      updatedAt: '',
    });
    expect(edit).toMatchObject({ days: '3', enabled: false, messages: { en: '', es: 'c' } });
    const parsed = parseRuleForm(edit);
    if (!parsed.ok) throw new Error('inválido');
    expect(toUpdateInput(parsed.value)).not.toHaveProperty('type');
  });
});
