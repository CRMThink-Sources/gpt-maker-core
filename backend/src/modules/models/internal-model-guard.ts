import { HttpStatus } from '@nestjs/common';
import type { AiModelProvider, EngineKind } from '@gptmaker/contracts';
import { DomainError } from '../../shared/http/api-exception.filter';

/**
 * Guarda de modelo interno (spec openrouter-models e internal-engine, designs D3 e D5). Com o
 * motor próprio desligado (`INTERNAL_ENGINE_ENABLED=false`, o padrão), modelo `openrouter` não
 * aparece em nenhuma listagem do portal, não é atribuído a agente e nunca vira `prefferModel` no
 * GPTMaker. Ligado, é atribuível a quem o plano e a liberação por portal permitem. Em qualquer
 * caso, nunca é padrão nem substituto na remoção de outro modelo.
 *
 * O interruptor é configurado no boot (`main.api.ts` e `main.worker.ts`), como a cifra de colunas;
 * testes o ligam e desligam com `configureInternalEngine`.
 */
let internalEngineEnabled = false;

export function configureInternalEngine(enabled: boolean): void {
  internalEngineEnabled = enabled;
}

export const isInternalEngineEnabled = (): boolean => internalEngineEnabled;

/** Provedores que agentes e listagens do portal podem usar agora. */
export function assignableProviders(): AiModelProvider[] {
  return internalEngineEnabled ? ['gptmaker', 'openrouter'] : ['gptmaker'];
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

/** Motor que responde um agente com este modelo: pelo provedor do modelo (design D2). */
export const engineOf = (model: { provider: AiModelProvider }): EngineKind =>
  model.provider === 'openrouter' ? 'internal' : 'gptmaker';
