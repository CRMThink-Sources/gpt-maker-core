import {
  INACTIVITY_WINDOW_HOURS,
  type InactivityRules,
  type InactivityStep,
} from '@gptmaker/contracts';

export interface DueInactivityStep {
  /** Posição do degrau na lista (1 = primeiro); é o valor que `inactivity_step` passa a guardar. */
  number: number;
  step: InactivityStep;
}

/**
 * Degrau de inatividade a executar agora (spec agent-inactivity, design D4). O prazo de cada degrau
 * conta da última resposta do agente, não do degrau anterior. Entre os vencidos que ainda não foram
 * cumpridos vale só o de maior prazo: os anteriores, não executados (worker parado, fora do
 * horário), são tidos como cumpridos. Passadas 24 h da resposta nada mais dispara.
 */
export function dueInactivityStep(input: {
  rules: InactivityRules;
  lastAgentReplyAt: Date;
  completedSteps: number;
  now: Date;
}): DueInactivityStep | null {
  const elapsedMs = input.now.getTime() - input.lastAgentReplyAt.getTime();
  if (elapsedMs < 0 || elapsedMs > INACTIVITY_WINDOW_HOURS * 60 * 60_000) return null;

  let due: DueInactivityStep | null = null;
  input.rules.forEach((step, index) => {
    const number = index + 1;
    if (number > input.completedSteps && step.afterMinutes * 60_000 <= elapsedMs) {
      due = { number, step };
    }
  });
  return due;
}
