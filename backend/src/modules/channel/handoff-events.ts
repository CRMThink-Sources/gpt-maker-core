import { Inject, Injectable, Logger } from '@nestjs/common';
import { DB, type Database } from '../../shared/database/database.module';
import { handoffEvent } from '../../shared/database/schema/index';
import type { HandoffReason } from './handoff-note.types';

/**
 * Registra cada transferência para humano para o painel de resultados (spec
 * `agent-results-panel`). Só ids e o código do motivo, nunca texto. Nunca lança: o registro não
 * pode impedir nem desfazer a transferência.
 */
@Injectable()
export class HandoffEvents {
  private readonly logger = new Logger(HandoffEvents.name);

  constructor(@Inject(DB) private readonly db: Database) {}

  /** Idempotente por (tenant, diálogo, `ref`): a retentativa da mesma transferência não duplica. */
  async record(input: {
    tenantId: string;
    agentId: string;
    dialogId: string;
    reason: HandoffReason;
    ref: string;
  }): Promise<void> {
    try {
      await this.db
        .insert(handoffEvent)
        .values({
          tenantId: input.tenantId,
          agentId: input.agentId,
          dialogId: input.dialogId,
          reason: input.reason,
          ref: input.ref,
        })
        .onConflictDoNothing({
          target: [handoffEvent.tenantId, handoffEvent.dialogId, handoffEvent.ref],
        });
    } catch (error) {
      // Só o nome do erro: a mensagem pode carregar dados da conversa.
      this.logger.warn(
        { dialogId: input.dialogId, error: (error as Error).name },
        'registro da transferência falhou',
      );
    }
  }
}
