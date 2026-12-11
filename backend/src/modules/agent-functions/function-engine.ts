import type { CompiledAgent, FunctionUnsupportedItem } from '@gptmaker/contracts';
import { eq } from 'drizzle-orm';
import type { Database } from '../../shared/database/database.module';
import { aiModel } from '../../shared/database/schema/index';
import { engineOf } from '../models';

/**
 * Agente de motor interno pelo modelo (design D1): mesmo critério do `TrainingService`, que vale
 * também para o agente que trocou de modelo e mantém o espelho no GPTMaker. Sem modelo escolhido
 * vale o padrão do catálogo, que nunca é interno.
 */
export async function isInternalModel(db: Database, modelId: string | undefined): Promise<boolean> {
  if (!modelId) return false;
  const [model] = await db
    .select({ provider: aiModel.provider })
    .from(aiModel)
    .where(eq(aiModel.id, modelId));
  return model ? engineOf(model) === 'internal' : false;
}

/**
 * O que o motor aplica de fato (design D5): no interno as regras de transferência para outros
 * agentes ficam de fora do plano e do estado publicado, para "nada mudou" continuar valendo e para
 * uma volta ao GPTMaker publicar as regras na próxima vez.
 */
export function compiledForEngine(compiled: CompiledAgent, internal: boolean): CompiledAgent {
  return internal ? { ...compiled, transfers: [] } : compiled;
}

/** Itens da função que o motor interno não cobre (design D4). */
export function unsupportedOf(
  compiled: CompiledAgent,
  internal: boolean,
): FunctionUnsupportedItem[] {
  return internal
    ? compiled.transfers.map((transfer) => ({ kind: 'TRANSFER', key: transfer.key }))
    : [];
}
