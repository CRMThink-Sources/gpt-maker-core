import { LOCALES, TRAINING_TEXT_MAX, type Locale } from '@gptmaker/contracts';
import { describe, expect, it } from 'vitest';
import { MESSAGES } from '@/i18n/config';
import { AREA_IDS, FAQ_IDS, STEP_IDS } from './content';

type Dict = Record<string, unknown>;

/** Valor de uma chave com pontos (`tabs.trainings`) dentro de um namespace. */
function pick(locale: Locale, namespace: keyof (typeof MESSAGES)['pt-BR'], path: string): string {
  let node: unknown = MESSAGES[locale][namespace];
  for (const part of path.split('.')) node = (node as Dict | undefined)?.[part];
  if (typeof node !== 'string') throw new Error(`${namespace}.${path} não existe em ${locale}`);
  return node;
}

/** Todo o texto do guia de um idioma, num bloco só, para procurar nomes de tela. */
function guideText(locale: Locale): string {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (typeof node === 'string') out.push(node);
    else if (node && typeof node === 'object') Object.values(node).forEach(walk);
  };
  walk(MESSAGES[locale].teamGuide);
  return out.join('\n');
}

function stepsText(locale: Locale): string {
  return STEP_IDS.flatMap((id) => {
    const step = MESSAGES[locale].teamGuide.steps[id] as Record<string, string>;
    return Object.values(step);
  }).join('\n');
}

describe('guia do time de atendentes: conteúdo', () => {
  it.each(LOCALES)('%s traz todos os passos, áreas e perguntas', (locale) => {
    const g = MESSAGES[locale].teamGuide;
    for (const id of STEP_IDS) expect(g.steps[id].title.length).toBeGreaterThan(0);
    for (const id of AREA_IDS) expect(g.models[id].text.length).toBeGreaterThan(0);
    for (const id of FAQ_IDS) expect(g.faq[id].q.length).toBeGreaterThan(0);
  });

  it.each(LOCALES)('%s: nenhum modelo de treinamento passa do limite do app', (locale) => {
    for (const id of AREA_IDS) {
      const { text } = MESSAGES[locale].teamGuide.models[id];
      expect(text.length, `${locale} ${id}`).toBeLessThanOrEqual(TRAINING_TEXT_MAX);
    }
  });
});

describe('guia do time de atendentes: nomes de interface', () => {
  // Cada nome citado no guia precisa existir no app, no mesmo idioma (spec agent-team-guide,
  // "Passo a passo fiel ao produto"). A origem é o dicionário do próprio app.
  const NAMES: Array<[string, keyof (typeof MESSAGES)['pt-BR'], string]> = [
    ['Novo atendente', 'home', 'newAgent'],
    ['aba Função', 'agentDetail', 'layout.tabs.function'],
    ['aba Treinamentos', 'agentDetail', 'layout.tabs.trainings'],
    ['aba Intenções', 'agentDetail', 'layout.tabs.intentions'],
    ['aba Gatilhos', 'agentDetail', 'layout.tabs.triggers'],
    ['faixa Canal de atendimento', 'agentChannel', 'bar.title'],
    ['Colocar para atender', 'agentChannel', 'bar.attach'],
    ['Transferir para atendente', 'triggers', 'actions.TRANSFER_TO_HUMAN.label'],
    ['Atendente sem resposta', 'triggers', 'events.onLackKnowLedge.label'],
  ];

  it.each(LOCALES)('%s: os nomes citados são os que o app mostra', (locale) => {
    const text = stepsText(locale) + '\n' + guideText(locale);
    for (const [, namespace, path] of NAMES) {
      const name = pick(locale, namespace, path);
      // A aba/faixa pode ser citada só pelo nome (sem "aba"/"faixa"): o nome tem que aparecer.
      expect(text, `${locale}: "${name}" (${namespace}.${path})`).toContain(name);
    }
  });

  it.each(LOCALES)('%s: usa o rótulo "Publicar" do app', (locale) => {
    const publish = pick(locale, 'agentFunction', 'preview.publish');
    expect(stepsText(locale)).toContain(publish);
  });

  it.each(LOCALES)('%s: não cita telas do GPTMaker que o GPTThink não tem', (locale) => {
    const text = guideText(locale).toLowerCase();
    const forbidden = [
      'regras de transferência',
      'devolver ao finalizar',
      'perfil e trabalho',
      'bots >',
      'transfer rules',
      'return on finish',
      'reglas de transferencia',
      'devolver al finalizar',
      'perfil y trabajo',
    ];
    for (const word of forbidden) expect(text, `${locale}: "${word}"`).not.toContain(word);
    // Limite de bots do Bitrix24 não foi confirmado no app: o guia não o afirma.
    expect(text).not.toMatch(/5 bots|cinco bots|five bots|5 botes|cinco botes/);
  });
});
