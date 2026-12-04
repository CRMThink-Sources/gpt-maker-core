import { HttpStatus } from '@nestjs/common';
import type { AiModelProvider } from '@gptmaker/contracts';
import { DomainError } from '../../shared/http/api-exception.filter';

/**
 * Guarda de modelo interno (spec openrouter-models, design D3). Enquanto o motor próprio de
 * execução não existir (projeto 2 da substituição do GPTMaker), modelo `openrouter` não aparece em
 * nenhuma listagem do portal, não é atribuído a agente e nunca vira `prefferModel` no GPTMaker.
 * Este é o ÚNICO ponto a mudar quando o motor entrar: o projeto do motor troca a regra por uma
 * baseada no `engine` do agente.
 */
export const INTERNAL_ENGINE_AVAILABLE = false;

/** Provedores que agentes e listagens do portal podem usar agora. */
export function assignableProviders(): AiModelProvider[] {
  return INTERNAL_ENGINE_AVAILABLE ? ['gptmaker', 'openrouter'] : ['gptmaker'];
}

export const isAssignable = (model: { provider: AiModelProvider }): boolean =>
  assignableProviders().includes(model.provider);

/** Recusa atribuir o modelo a um agente (criação, edição ou migração de modelo removido). */
export function assertAssignable(model: { provider: AiModelProvider }): void {
  if (!isAssignable(model)) {
    throw new DomainError(
      'MODEL_NOT_ASSIGNABLE',
      'Modelos internos ainda não podem ser usados por agentes',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
}
