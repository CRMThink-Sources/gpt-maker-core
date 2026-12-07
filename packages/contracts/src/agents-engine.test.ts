import { describe, expect, it } from 'vitest';
import {
  engineKindSchema,
  unsupportedFeatureSchema,
  unsupportedFeaturesOf,
  updateAgentSchema,
} from './agents';

describe('motor do agente (contrato)', () => {
  it('aceita só os dois motores', () => {
    expect(engineKindSchema.parse('gptmaker')).toBe('gptmaker');
    expect(engineKindSchema.parse('internal')).toBe('internal');
    expect(engineKindSchema.safeParse('openrouter').success).toBe(false);
  });

  it.each([
    'client_mcp',
    'calendar',
    'triggers',
    'video_training',
    'website_training',
    'document_training',
    'training_image',
    'knowledge_by_function',
    'audio_input',
    'reminder',
    'message_grouping',
  ])('reconhece o recurso não suportado %s', (feature) => {
    expect(unsupportedFeatureSchema.safeParse(feature).success).toBe(true);
  });

  it('a edição aceita a confirmação da troca de motor junto com o modelo', () => {
    const parsed = updateAgentSchema.parse({
      modelId: '2f1f5f0e-0b0e-4f0e-8f0e-0b0e4f0e8f0e',
      confirmEngineSwitch: true,
    });
    expect(parsed.confirmEngineSwitch).toBe(true);
  });

  it('a confirmação sozinha não é uma edição e precisa ser booleana', () => {
    expect(updateAgentSchema.safeParse({ confirmEngineSwitch: true }).success).toBe(false);
    expect(updateAgentSchema.safeParse({ confirmEngineSwitch: 'sim' }).success).toBe(false);
    expect(
      updateAgentSchema.safeParse({
        confirmEngineSwitch: true,
        modelId: '6f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f',
      }).success,
    ).toBe(true);
  });
});

describe('recursos sem suporte por motor', () => {
  it('o GPTMaker cobre tudo e o interno ainda não cobre os recursos do corte', () => {
    expect(unsupportedFeaturesOf('gptmaker')).toEqual([]);
    expect(unsupportedFeaturesOf('internal')).toEqual([
      'client_mcp',
      'calendar',
      'triggers',
      'video_training',
      'website_training',
      'document_training',
      'training_image',
      'knowledge_by_function',
      'audio_input',
      'reminder',
      'message_grouping',
    ]);
  });
});
