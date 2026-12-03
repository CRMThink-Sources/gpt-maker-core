import { describe, expect, it } from 'vitest';
import {
  BROADCAST_MESSAGE_MAX,
  BROADCAST_TENANTS_MAX,
  broadcastAudienceFilterSchema,
  createBroadcastSchema,
} from './admin-broadcasts';

const tenantId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const valido = {
  idempotencyKey: '11111111-1111-4111-8111-111111111111',
  title: 'Ativar o trial',
  messages: { 'pt-BR': 'Ative o seu trial.' },
  tenantIds: [tenantId(1)],
  audienceMode: 'MANUAL' as const,
};

describe('createBroadcastSchema', () => {
  it('aceita só o texto em pt-BR', () => {
    const resultado = createBroadcastSchema.parse(valido);
    expect(resultado.messages).toEqual({ 'pt-BR': 'Ative o seu trial.' });
  });

  it('recusa sem o texto em pt-BR', () => {
    const resultado = createBroadcastSchema.safeParse({
      ...valido,
      messages: { en: 'Activate your trial.' },
    });
    expect(resultado.success).toBe(false);
  });

  it('recusa texto em pt-BR só com espaços', () => {
    const resultado = createBroadcastSchema.safeParse({
      ...valido,
      messages: { 'pt-BR': '   ' },
    });
    expect(resultado.success).toBe(false);
  });

  it('trata en e es vazios como ausentes', () => {
    const resultado = createBroadcastSchema.parse({
      ...valido,
      messages: { 'pt-BR': 'Olá', en: '  ', es: '' },
    });
    expect(resultado.messages.en).toBeUndefined();
    expect(resultado.messages.es).toBeUndefined();
  });

  it.each(['pt-BR', 'en', 'es'] as const)('recusa texto %s acima do limite', (idioma) => {
    const resultado = createBroadcastSchema.safeParse({
      ...valido,
      messages: { 'pt-BR': 'Olá', [idioma]: 'a'.repeat(BROADCAST_MESSAGE_MAX + 1) },
    });
    expect(resultado.success).toBe(false);
  });

  it('aceita texto no limite exato', () => {
    const resultado = createBroadcastSchema.safeParse({
      ...valido,
      messages: { 'pt-BR': 'a'.repeat(BROADCAST_MESSAGE_MAX) },
    });
    expect(resultado.success).toBe(true);
  });

  it('recusa campanha sem portais', () => {
    expect(createBroadcastSchema.safeParse({ ...valido, tenantIds: [] }).success).toBe(false);
  });

  it('aceita até 500 portais e recusa 501', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => tenantId(i + 1));
    expect(
      createBroadcastSchema.safeParse({ ...valido, tenantIds: ids(BROADCAST_TENANTS_MAX) }).success,
    ).toBe(true);
    expect(
      createBroadcastSchema.safeParse({ ...valido, tenantIds: ids(BROADCAST_TENANTS_MAX + 1) })
        .success,
    ).toBe(false);
  });

  it('remove portais repetidos', () => {
    const resultado = createBroadcastSchema.parse({
      ...valido,
      tenantIds: [tenantId(1), tenantId(2), tenantId(1)],
    });
    expect(resultado.tenantIds).toEqual([tenantId(1), tenantId(2)]);
  });

  it('recusa chave de idempotência que não é UUID', () => {
    expect(createBroadcastSchema.safeParse({ ...valido, idempotencyKey: 'abc' }).success).toBe(
      false,
    );
  });

  it('recusa título vazio', () => {
    expect(createBroadcastSchema.safeParse({ ...valido, title: '  ' }).success).toBe(false);
  });
});

describe('broadcastAudienceFilterSchema', () => {
  it('aceita filtro vazio (sem restrição além de portais ativos)', () => {
    expect(broadcastAudienceFilterSchema.parse({})).toEqual({});
  });

  it('aceita trial não ativado com instalação há 1 dia', () => {
    const filtro = broadcastAudienceFilterSchema.parse({
      trialNotActivated: true,
      installedAtLeastDays: 1,
    });
    expect(filtro).toEqual({ trialNotActivated: true, installedAtLeastDays: 1 });
  });

  it('recusa status de assinatura desconhecido e lista vazia', () => {
    expect(broadcastAudienceFilterSchema.safeParse({ subscriptionStatus: ['x'] }).success).toBe(
      false,
    );
    expect(broadcastAudienceFilterSchema.safeParse({ subscriptionStatus: [] }).success).toBe(false);
  });

  it('recusa idioma não suportado e dias inválidos', () => {
    expect(broadcastAudienceFilterSchema.safeParse({ locales: ['fr'] }).success).toBe(false);
    expect(broadcastAudienceFilterSchema.safeParse({ noMessagesForDays: 0 }).success).toBe(false);
    expect(broadcastAudienceFilterSchema.safeParse({ installedAtLeastDays: -1 }).success).toBe(
      false,
    );
  });
});
