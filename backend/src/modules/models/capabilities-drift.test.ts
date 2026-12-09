import type { ModelCapabilities } from '@gptmaker/contracts';
import { describe, expect, it } from 'vitest';
import { detectCapabilitiesDrift } from './capabilities-drift';
import type { NormalizedOpenRouterModel } from './openrouter/openrouter.normalize';

const caps = (over: Partial<ModelCapabilities> = {}): ModelCapabilities => ({
  supportsTools: true,
  reasoning: false,
  structuredOutputs: false,
  parameters: ['temperature', 'tools'],
  inputModalities: ['text'],
  outputModalities: ['text'],
  ...over,
});

const current = (capabilities: ModelCapabilities | null): NormalizedOpenRouterModel => ({
  id: 'a/b',
  name: 'A B',
  contextLength: 1000,
  pricePromptUsd: 1,
  priceCompletionUsd: 1,
  available: true,
  capabilities,
});

describe('detectCapabilitiesDrift', () => {
  it('sem divergência quando são iguais', () => {
    expect(detectCapabilitiesDrift(caps(), current(caps()))).toBeNull();
  });

  it('parâmetros que a tela não mostra não geram aviso', () => {
    expect(
      detectCapabilitiesDrift(caps(), current(caps({ parameters: ['tools', 'top_p', 'seed'] }))),
    ).toBeNull();
  });

  it('modelo sumido do catálogo não gera aviso', () => {
    expect(detectCapabilitiesDrift(caps(), undefined)).toBeNull();
  });

  it('catálogo sem capacidades informadas não gera aviso (desconhecido não é perda)', () => {
    expect(detectCapabilitiesDrift(caps(), current(null))).toBeNull();
  });

  it('destaca a perda de ferramentas', () => {
    const drift = detectCapabilitiesDrift(
      caps(),
      current(caps({ supportsTools: false, parameters: ['temperature'] })),
    );
    expect(drift).toMatchObject({ recorded: true, lostTools: true, removed: ['tools'], added: [] });
  });

  it('lista o que entrou, inclusive modalidade', () => {
    const drift = detectCapabilitiesDrift(
      caps(),
      current(
        caps({
          parameters: ['reasoning', 'temperature', 'tools'],
          inputModalities: ['image', 'text'],
        }),
      ),
    );
    expect(drift).toMatchObject({
      lostTools: false,
      added: ['input:image', 'reasoning'],
      removed: [],
    });
  });

  it('modelo sem foto gravada gera aviso para gravar a primeira', () => {
    expect(detectCapabilitiesDrift(null, current(caps()))).toMatchObject({
      recorded: false,
      lostTools: false,
    });
  });
});
