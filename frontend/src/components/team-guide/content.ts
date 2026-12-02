/**
 * Estrutura do guia "Time de Atendentes de IA" (spec agent-team-guide). Os textos ficam em
 * `teamGuide.json` (um por idioma); aqui só quantos itens existem e os limites.
 */

/** Passos do passo a passo, na ordem em que o cliente os executa (chaves `steps.<id>`). */
export const STEP_IDS = ['s1', 's2', 's3', 's4', 's5', 's6'] as const;

/** Passos que têm um segundo parágrafo (`steps.<id>.p2`). */
export const STEPS_WITH_NOTE: readonly (typeof STEP_IDS)[number][] = ['s1', 's3', 's5'];

/** Áreas do exemplo, as mesmas que a função Recepção sabe encaminhar. */
export const AREA_IDS = ['sales', 'support', 'finance'] as const;
export type AreaId = (typeof AREA_IDS)[number];

/** Perguntas frequentes (chaves `faq.<id>.q` e `faq.<id>.a`). */
export const FAQ_IDS = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6'] as const;

/** Seções do índice de âncoras, na ordem da página (id do elemento = chave). */
export const SECTION_IDS = ['why', 'roles', 'steps', 'models', 'chat', 'faq'] as const;
export type SectionId = (typeof SECTION_IDS)[number];

/**
 * A partir de quantos treinamentos a tela de treinamento sugere dividir o atendente em um time
 * (spec agent-team-guide, "Entrada pela tela de treinamento"). Valor único para ajustar depois.
 */
export const TEAM_GUIDE_HINT_MIN_TRAININGS = 20;
