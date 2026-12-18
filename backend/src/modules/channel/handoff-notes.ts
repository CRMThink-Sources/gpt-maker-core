import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { DB, type Database } from '../../shared/database/database.module';
import { agent, aiModel } from '../../shared/database/schema/index';
import { engineOf } from '../models';
import { HandoffNoteSender } from './handoff-note.sender';
import type { HandoffNoteJob } from './handoff-note.types';

export * from './handoff-note.types';

/**
 * Publica a nota de resumo de uma transferência (spec agent-handoff-note). Só para agente de motor
 * interno. Quem transfere chama **antes** de passar a conversa ao operador, porque o Bitrix24 tira
 * o bot do chat (design D1). Nunca lança: a nota não pode impedir a transferência.
 */
@Injectable()
export class HandoffNotes {
  private readonly logger = new Logger(HandoffNotes.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(DB) private readonly db: Database,
    private readonly sender: HandoffNoteSender,
  ) {}

  async deliver(job: HandoffNoteJob): Promise<void> {
    // Só diálogo de Linha Aberta (`chat123`) tem onde receber a nota.
    if (!this.env.HANDOFF_NOTE_ENABLED || !/^chat\d+$/.test(job.dialogId)) return;
    try {
      const [row] = await this.db
        .select({ provider: aiModel.provider })
        .from(agent)
        .innerJoin(aiModel, eq(aiModel.id, agent.modelId))
        .where(and(eq(agent.id, job.agentId), eq(agent.tenantId, job.tenantId)));
      if (!row || engineOf(row) !== 'internal') return;
      await this.sender.send(job);
    } catch (error) {
      // Só o nome do erro: a mensagem pode carregar o texto da conversa.
      this.logger.warn(
        { dialogId: job.dialogId, error: (error as Error).name },
        'nota da transferência falhou',
      );
    }
  }
}
