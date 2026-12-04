import { HttpStatus } from '@nestjs/common';
import { DomainError } from './api-exception.filter';

/** Linha de agente com o id do espelho no GPTMaker garantido (spec internal-engine, design D3). */
export type WithGptmakerId<T extends { gptmakerAgentId: string | null }> = T & {
  gptmakerAgentId: string;
};

/** Agente de motor interno não tem espelho no GPTMaker: quem varre agentes pula os sem id. */
export function hasGptmakerId<T extends { gptmakerAgentId: string | null }>(
  row: T,
): row is WithGptmakerId<T> {
  return row.gptmakerAgentId !== null;
}

/**
 * Exige o espelho no GPTMaker numa operação do usuário que só existe lá (treinamento, intenção,
 * MCP do cliente, ferramentas de CRM, publicação de função). Agente de motor interno ⇒ 422 claro.
 */
export function requireGptmakerId<T extends { gptmakerAgentId: string | null }>(
  row: T,
): WithGptmakerId<T> {
  if (!hasGptmakerId(row)) {
    throw new DomainError(
      'AGENT_WITHOUT_GPTMAKER',
      'Este agente usa o motor interno e esta operação ainda não está disponível nele',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  return row;
}
