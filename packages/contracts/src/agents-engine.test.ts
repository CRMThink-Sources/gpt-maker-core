import { describe, expect, it } from 'vitest';
import { engineKindSchema, unsupportedFeatureSchema, unsupportedFeaturesOf } from './agents';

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
    'function_transfer',
    'audio_input',
    'reminder',
    'message_grouping',
  ])('reconhece o recurso não suportado %s', (feature) => {
    expect(unsupportedFeatureSchema.safeParse(feature).success).toBe(true);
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
      'function_transfer',
      'audio_input',
      'reminder',
      'message_grouping',
    ]);
  });
});
