import { describe, expect, it } from 'vitest';
import { updateAgentSchema } from './agents';
import { inactivityRulesSchema } from './inactivity';

const msg = (afterMinutes: number, message = 'Ainda está por aí?') => ({
  afterMinutes,
  action: 'SEND_MESSAGE' as const,
  message,
});
const transfer = (afterMinutes: number) => ({ afterMinutes, action: 'TRANSFER' as const });

describe('inactivityRulesSchema', () => {
  it.each([
    ['um degrau de mensagem', [msg(10)]],
    ['mensagem e transferência', [msg(10), transfer(30)]],
    ['três degraus', [msg(5), msg(10), transfer(30)]],
    ['limites de prazo', [msg(1), transfer(1440)]],
  ])('aceita %s', (_nome, rules) => {
    expect(inactivityRulesSchema.safeParse(rules).success).toBe(true);
  });

  it.each([
    ['lista vazia', []],
    ['mais de três degraus', [msg(1), msg(2), msg(3), msg(4)]],
    ['prazos repetidos', [msg(10), msg(10)]],
    ['prazos fora de ordem', [msg(20), msg(10)]],
    ['prazo zero', [msg(0)]],
    ['prazo acima de 1440', [msg(1441)]],
    ['prazo fracionado', [msg(1.5)]],
    ['transferência antes de outro degrau', [transfer(10), msg(20)]],
    ['duas transferências', [transfer(10), transfer(20)]],
    ['mensagem vazia', [msg(10, '   ')]],
    ['mensagem com mais de 1000 caracteres', [msg(10, 'a'.repeat(1001))]],
    ['transferência com texto', [{ afterMinutes: 10, action: 'TRANSFER', message: 'oi' }]],
    ['ação desconhecida', [{ afterMinutes: 10, action: 'CLOSE' }]],
  ])('recusa %s', (_nome, rules) => {
    expect(inactivityRulesSchema.safeParse(rules).success).toBe(false);
  });

  it('indica o degrau com problema', () => {
    const result = inactivityRulesSchema.safeParse([msg(10), msg(5)]);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([1, 'afterMinutes']);
  });
});

describe('updateAgentSchema (inatividade)', () => {
  it('aceita degraus', () => {
    expect(updateAgentSchema.safeParse({ inactivityRules: [msg(10), transfer(30)] }).success).toBe(
      true,
    );
  });
  it('null remove', () => {
    expect(updateAgentSchema.parse({ inactivityRules: null }).inactivityRules).toBeNull();
  });
  it('campo ausente não altera', () => {
    expect(updateAgentSchema.parse({ name: 'Ana' }).inactivityRules).toBeUndefined();
  });
});
