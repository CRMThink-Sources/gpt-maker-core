import type { AvailableModel } from '@gptmaker/contracts';
import { describe, expect, it } from 'vitest';
import { needsEngineConfirmation, selectedEngine, unsupportedOn } from './agent-engine';

const model = (id: string, engine: AvailableModel['engine']): AvailableModel => ({
  id,
  code: id,
  displayName: id,
  description: null,
  creditsPerResponse: 1,
  isDefault: false,
  engine,
});
const models = [model('gpt', 'gptmaker'), model('interno', 'internal')];

describe('motor do agente na tela', () => {
  it('modelo atual mantém o motor atual, mesmo fora da lista', () => {
    expect(selectedEngine([], { modelId: 'velho', engine: 'gptmaker' }, 'velho')).toBe('gptmaker');
  });

  it('outro modelo usa o motor informado na lista', () => {
    const current = { modelId: 'gpt', engine: 'gptmaker' as const };
    expect(selectedEngine(models, current, 'interno')).toBe('internal');
    expect(selectedEngine(models, current, 'gpt')).toBe('gptmaker');
  });

  it('modelo desconhecido não muda o motor', () => {
    expect(selectedEngine(models, { modelId: 'gpt', engine: 'gptmaker' }, 'x')).toBe('gptmaker');
  });

  it('só a troca de motor exige confirmação', () => {
    expect(needsEngineConfirmation('gptmaker', 'internal')).toBe(true);
    expect(needsEngineConfirmation('internal', 'gptmaker')).toBe(true);
    expect(needsEngineConfirmation('gptmaker', 'gptmaker')).toBe(false);
    expect(needsEngineConfirmation('internal', 'internal')).toBe(false);
  });

  it('o motor interno lista o que não cobre; o GPTMaker, nada', () => {
    expect(unsupportedOn('gptmaker')).toEqual([]);
    expect(unsupportedOn('internal')).toEqual(
      expect.arrayContaining(['reminder', 'message_grouping', 'audio_input']),
    );
  });
});
