import type { AvailableModel } from '@gptmaker/contracts';
import { describe, expect, it } from 'vitest';
import { initialValues } from './agent-fields';

const model = (id: string, over: Partial<AvailableModel> = {}): AvailableModel => ({
  id,
  code: id,
  displayName: id,
  description: null,
  creditsPerResponse: 1,
  isDefault: false,
  isInitial: false,
  engine: 'gptmaker',
  ...over,
});

describe('modelo pré-selecionado no formulário de agente', () => {
  it('agente novo vem com o modelo inicial quando o tenant pode usá-lo', () => {
    const models = [
      model('barato'),
      model('padrao', { isDefault: true }),
      model('interno', { isInitial: true, engine: 'internal' }),
    ];

    expect(initialValues(undefined, models).modelId).toBe('interno');
  });

  it('sem modelo inicial, vem o padrão do catálogo', () => {
    const models = [model('barato'), model('padrao', { isDefault: true })];

    expect(initialValues(undefined, models).modelId).toBe('padrao');
  });

  it('sem inicial nem padrão na lista, vem o primeiro', () => {
    expect(initialValues(undefined, [model('a'), model('b')]).modelId).toBe('a');
    expect(initialValues(undefined, []).modelId).toBe('');
  });

  it('agente existente mantém o próprio modelo, mesmo havendo um inicial', () => {
    const models = [model('atual'), model('interno', { isInitial: true, engine: 'internal' })];
    const agent = { model: { id: 'atual' } } as Parameters<typeof initialValues>[0];

    expect(initialValues(agent, models).modelId).toBe('atual');
  });
});
