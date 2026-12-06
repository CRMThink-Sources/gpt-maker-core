import { describe, expect, it } from 'vitest';
import {
  createInternalModelSchema,
  modelTenantAccessSchema,
  openRouterModelIdSchema,
  pricingSettingsSchema,
} from './models';

describe('openRouterModelIdSchema', () => {
  it.each(['openai/gpt-4.1-mini', 'anthropic/claude-sonnet-4:beta', 'meta-llama/llama-3.1-8b'])(
    'aceita %s',
    (id) => {
      expect(openRouterModelIdSchema.safeParse(id).success).toBe(true);
    },
  );

  it.each(['gpt-4', '/modelo', 'openai/', 'openai/ modelo', ''])('recusa %j', (id) => {
    expect(openRouterModelIdSchema.safeParse(id).success).toBe(false);
  });
});

describe('createInternalModelSchema', () => {
  const base = {
    openrouterModelId: 'openai/gpt-4.1-mini',
    displayName: 'GPT 4.1 mini',
    creditsPerResponse: 2,
  };

  it('aceita o cadastro mínimo e ativa por padrão', () => {
    const parsed = createInternalModelSchema.parse(base);
    expect(parsed.active).toBe(true);
  });

  it.each([0, -1, 1.5])('recusa créditos por resposta %s', (creditsPerResponse) => {
    expect(createInternalModelSchema.safeParse({ ...base, creditsPerResponse }).success).toBe(
      false,
    );
  });

  it('ignora preço enviado pela tela (o servidor grava o do catálogo)', () => {
    const parsed = createInternalModelSchema.parse({ ...base, pricePromptUsd: 99 });
    expect(parsed).not.toHaveProperty('pricePromptUsd');
  });
});

describe('pricingSettingsSchema', () => {
  const base = {
    creditValueBrl: 0.0788,
    usdBrl: 5.5,
    marginPct: 100,
    avgInputTokens: 3000,
    avgOutputTokens: 500,
  };

  it('aceita margem zero', () => {
    expect(pricingSettingsSchema.safeParse({ ...base, marginPct: 0 }).success).toBe(true);
  });

  it.each([
    ['câmbio zero', { usdBrl: 0 }],
    ['margem negativa', { marginPct: -1 }],
    ['valor do crédito zero', { creditValueBrl: 0 }],
    ['tokens médios fracionados', { avgInputTokens: 10.5 }],
    ['tokens de saída zero', { avgOutputTokens: 0 }],
  ])('recusa %s', (_nome, override) => {
    expect(pricingSettingsSchema.safeParse({ ...base, ...override }).success).toBe(false);
  });
});

describe('modelTenantAccessSchema', () => {
  it('aceita restrição desligada com a lista preservada', () => {
    const tenantId = '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
    expect(
      modelTenantAccessSchema.safeParse({ restrictToTenants: false, tenantIds: [tenantId] })
        .success,
    ).toBe(true);
  });

  it('recusa id de tenant que não é uuid', () => {
    expect(
      modelTenantAccessSchema.safeParse({ restrictToTenants: true, tenantIds: ['abc'] }).success,
    ).toBe(false);
  });
});
