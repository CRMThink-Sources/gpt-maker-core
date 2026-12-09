import type {
  CreditSuggestion,
  ModelCapabilities,
  ModelCapabilitiesDrift,
  OpenRouterCatalogItem,
} from '@gptmaker/contracts';
import { describe, expect, it } from 'vitest';
import {
  breakdownLines,
  capabilitiesDriftSummary,
  capabilityBadges,
  catalogItemState,
  filterCatalog,
  formatContext,
  formatPricePerMillion,
  perMillion,
} from './admin-models';

const item = (over: Partial<OpenRouterCatalogItem> = {}): OpenRouterCatalogItem => ({
  id: 'openai/gpt-4.1-mini',
  name: 'OpenAI: GPT-4.1 Mini',
  contextLength: 1_047_576,
  pricePromptUsd: 0.0000004,
  priceCompletionUsd: 0.0000016,
  available: true,
  capabilities: null,
  registered: false,
  suggestion: null,
  ...over,
});

describe('perMillion e formatPricePerMillion', () => {
  it('converte USD por token em USD por milhão sem ruído de ponto flutuante', () => {
    expect(perMillion(0.0000004)).toBe(0.4);
    expect(perMillion(0.0000016)).toBe(1.6);
    expect(perMillion(0.000015)).toBe(15);
  });

  it.each([
    [0.0000004, 'US$ 0,40'],
    [0.000015, 'US$ 15,00'],
    [0.00000015, 'US$ 0,15'],
    [0, 'US$ 0,00'],
    [null, '—'],
  ])('mostra %s como %s', (value, esperado) => {
    expect(formatPricePerMillion(value)).toBe(esperado);
  });
});

describe('formatContext', () => {
  it.each([
    [1_047_576, '1 mi'],
    [128_000, '128 mil'],
    [8_192, '8 mil'],
    [512, '512'],
    [null, '—'],
  ])('mostra %s como %s', (tokens, esperado) => {
    expect(formatContext(tokens)).toBe(esperado);
  });
});

describe('catalogItemState', () => {
  it('distingue cadastrável, já cadastrado e sem preço', () => {
    expect(catalogItemState(item())).toBe('ready');
    expect(catalogItemState(item({ registered: true }))).toBe('registered');
    expect(catalogItemState(item({ available: false }))).toBe('unavailable');
    // Sem preço vale mais que já cadastrado: não há o que fazer com ele.
    expect(catalogItemState(item({ available: false, registered: true }))).toBe('unavailable');
  });
});

describe('filterCatalog', () => {
  const items = [
    item({ id: 'anthropic/claude-opus', name: 'Anthropic: Claude Opus' }),
    item({ id: 'openai/gpt-4.1-mini', name: 'OpenAI: GPT-4.1 Mini' }),
    item({ id: 'openai/gpt-4.1', name: 'OpenAI: GPT-4.1' }),
    item({ id: 'openrouter/auto', name: 'Auto Router', available: false }),
  ];

  it('sem busca devolve tudo', () => {
    expect(filterCatalog(items, '  ')).toHaveLength(4);
  });

  it('busca por nome ou id, sem diferenciar maiúsculas nem acentos', () => {
    expect(filterCatalog(items, 'CLAUDE').map((i) => i.id)).toEqual(['anthropic/claude-opus']);
    expect(filterCatalog(items, 'openai/gpt').map((i) => i.id)).toEqual([
      'openai/gpt-4.1-mini',
      'openai/gpt-4.1',
    ]);
  });

  it('exige todos os termos digitados', () => {
    expect(filterCatalog(items, 'gpt mini').map((i) => i.id)).toEqual(['openai/gpt-4.1-mini']);
    expect(filterCatalog(items, 'gpt claude')).toEqual([]);
  });

  it('coloca os cadastráveis antes dos indisponíveis e dos já cadastrados, mantendo a ordem', () => {
    const result = filterCatalog(
      [
        item({ id: 'a/um', name: 'Um', available: false }),
        item({ id: 'a/dois', name: 'Dois', registered: true }),
        item({ id: 'a/tres', name: 'Três' }),
        item({ id: 'a/quatro', name: 'Quatro' }),
      ],
      'a/',
    );
    expect(result.map((i) => i.id)).toEqual(['a/tres', 'a/quatro', 'a/um', 'a/dois']);
  });
});

describe('breakdownLines', () => {
  const suggestion: CreditSuggestion = {
    credits: 1,
    costUsd: 0.002,
    costBrl: 0.011,
    terms: {
      tokensIn: 3000,
      tokensOut: 500,
      pricePromptUsd: 0.0000004,
      priceCompletionUsd: 0.0000016,
      usdBrl: 5.5,
      marginPct: 100,
      creditValueBrl: 0.0788,
    },
  };

  it('mostra cada termo da conta e o resultado', () => {
    const lines = breakdownLines(suggestion);
    expect(lines.map((l) => l.label)).toEqual([
      'Entrada',
      'Saída',
      'Custo por resposta',
      'Em reais',
      'Com a margem',
      'Valor de 1 crédito',
      'Sugestão',
    ]);
    expect(lines[0]?.value).toBe('3.000 tokens × US$ 0,40 por 1M = US$ 0,0012');
    expect(lines.at(-2)?.value).toBe('R$ 0,0788');
    expect(lines.at(-1)?.value).toBe('1 crédito por resposta');
  });

  it('usa o plural a partir de dois créditos', () => {
    expect(breakdownLines({ ...suggestion, credits: 12 }).at(-1)?.value).toBe(
      '12 créditos por resposta',
    );
  });
});

const caps = (over: Partial<ModelCapabilities> = {}): ModelCapabilities => ({
  supportsTools: true,
  reasoning: false,
  structuredOutputs: false,
  parameters: ['tools'],
  inputModalities: ['text'],
  outputModalities: ['text'],
  ...over,
});

describe('capabilityBadges', () => {
  it('desconhecido não gera selo algum', () => {
    expect(capabilityBadges(null)).toEqual([]);
  });

  it('mostra ferramentas, raciocínio e modalidades de entrada', () => {
    const labels = capabilityBadges(
      caps({ reasoning: true, inputModalities: ['text', 'image', 'audio'] }),
    ).map((b) => b.label);
    expect(labels).toEqual(['Ferramentas', 'Raciocínio', 'Imagem', 'Áudio']);
  });

  it('lista informada sem tools vira "Sem ferramentas" em destaque', () => {
    expect(capabilityBadges(caps({ supportsTools: false }))[0]).toMatchObject({
      label: 'Sem ferramentas',
      tone: 'amber',
    });
  });
});

describe('filterCatalog por ferramentas', () => {
  const withTools = item({ id: 'a/com', name: 'Com', capabilities: caps() });
  const without = item({ id: 'a/sem', name: 'Sem', capabilities: caps({ supportsTools: false }) });
  const unknown = item({ id: 'a/desconhecido', name: 'Desc', capabilities: null });

  it('só mostra quem informa suporte a ferramentas', () => {
    expect(filterCatalog([without, unknown, withTools], '', { onlyTools: true })).toEqual([
      withTools,
    ]);
  });

  it('sem o filtro mostra todos', () => {
    expect(filterCatalog([without, unknown, withTools], '')).toHaveLength(3);
  });
});

describe('capabilitiesDriftSummary', () => {
  const drift = (over: Partial<ModelCapabilitiesDrift> = {}): ModelCapabilitiesDrift => ({
    current: caps(),
    recorded: true,
    lostTools: false,
    added: [],
    removed: [],
    ...over,
  });

  it('destaca a perda de ferramentas', () => {
    expect(capabilitiesDriftSummary(drift({ lostTools: true, removed: ['tools'] }))).toMatchObject({
      critical: true,
      removed: ['Ferramentas'],
    });
  });

  it('traduz o que entrou e ignora chaves desconhecidas', () => {
    expect(
      capabilitiesDriftSummary(drift({ added: ['input:image', 'reasoning', 'x'] })).added,
    ).toEqual(['Imagem (entrada)', 'Raciocínio']);
  });

  it('modelo sem foto gravada não é crítico', () => {
    expect(capabilitiesDriftSummary(drift({ recorded: false }))).toMatchObject({
      critical: false,
      headline: 'Capacidades ainda não gravadas para este modelo',
    });
  });
});
