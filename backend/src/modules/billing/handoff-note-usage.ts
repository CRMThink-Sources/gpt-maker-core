import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { aiModel, engineUsage } from '../../shared/database/schema/index';
import { estimateCostUsd } from './engine-usage';

/** Origem em `engine_usage`: custo que não é resposta ao cliente (design resumo-na-transferencia D5). */
export const HANDOFF_NOTE_SOURCE = 'handoff_note';

/** Custo do resumo de transferência. Não debita créditos. */
@Injectable()
export class HandoffNoteUsage {
  private readonly logger = new Logger(HandoffNoteUsage.name);

  constructor(@Inject(DB) private readonly db: Database) {}

  async record(input: {
    tenantId: string;
    agentId: string;
    /** Identifica a nota; a chave única de `engine_usage` torna a gravação idempotente. */
    noteKey: string;
    openrouterModelId: string;
    usage: { promptTokens: number; completionTokens: number; reportedCostUsd: number | null };
  }): Promise<void> {
    const { usage } = input;
    const [model] = await this.db
      .select({
        id: aiModel.id,
        pricePromptUsd: aiModel.pricePromptUsd,
        priceCompletionUsd: aiModel.priceCompletionUsd,
      })
      .from(aiModel)
      .where(
        and(
          eq(aiModel.openrouterModelId, input.openrouterModelId),
          eq(aiModel.provider, 'openrouter'),
        ),
      )
      .orderBy(sql`${aiModel.deletedAt} is not null`, desc(aiModel.deletedAt))
      .limit(1);
    if (!model) {
      this.logger.warn(
        { model: input.openrouterModelId, ...usage },
        'modelo do resumo fora do catálogo: custo não registrado em engine_usage',
      );
      return;
    }
    const estimated = estimateCostUsd(usage, {
      pricePromptUsd: model.pricePromptUsd === null ? null : Number(model.pricePromptUsd),
      priceCompletionUsd:
        model.priceCompletionUsd === null ? null : Number(model.priceCompletionUsd),
    });
    await this.db
      .insert(engineUsage)
      .values({
        tenantId: input.tenantId,
        agentId: input.agentId,
        modelId: model.id,
        messageId: `handoff:${input.noteKey}`,
        source: HANDOFF_NOTE_SOURCE,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        estimatedCostUsd: estimated.toFixed(12),
        reportedCostUsd: usage.reportedCostUsd === null ? null : usage.reportedCostUsd.toFixed(12),
      })
      .onConflictDoNothing({ target: engineUsage.messageId });
  }
}
