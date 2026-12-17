import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { agentBot, tenant } from '../../shared/database/schema/index';
import { BitrixClient, BitrixError } from '../bitrix';
import type { HandoffNoteJob } from './handoff-note.types';

/**
 * Publica a nota dentro da conversa, como mensagem de sistema do bot (design
 * resumo-na-transferencia D6). A documentação do Bitrix24 não garante que o contato externo não a
 * receba: `HANDOFF_NOTE_ENABLED` só vai para a produção depois do teste no staging (tarefa 1.1).
 */
@Injectable()
export class HandoffNotePublisher {
  private readonly logger = new Logger(HandoffNotePublisher.name);

  constructor(
    private readonly bitrix: BitrixClient,
    @Inject(DB) private readonly db: Database,
  ) {}

  async publish(job: HandoffNoteJob, text: string): Promise<boolean> {
    const [bot] = await this.db
      .select({ botId: agentBot.botId, installationId: tenant.installationId })
      .from(agentBot)
      .innerJoin(tenant, eq(tenant.id, agentBot.tenantId))
      .where(and(eq(agentBot.tenantId, job.tenantId), eq(agentBot.agentId, job.agentId)));
    if (!bot) {
      this.logger.warn('nota da transferência: agente sem bot');
      return false;
    }
    try {
      await this.bitrix.call(Number(bot.installationId), 'imbot.v2.Chat.Message.send', {
        botId: Number(bot.botId),
        dialogId: job.dialogId,
        fields: { message: withoutBbCode(text), system: true, urlPreview: false },
      });
      return true;
    } catch (error) {
      if (!(error instanceof BitrixError)) throw error;
      // Só o código: a descrição do erro pode repetir o texto enviado.
      this.logger.warn({ code: error.code }, 'nota da transferência recusada pelo Bitrix24');
      return false;
    }
  }
}

/** O texto vem do contato e do modelo: sem isto, um `[USER=1]` mencionaria alguém no chat. */
function withoutBbCode(text: string): string {
  return text.replaceAll('[', '(').replaceAll(']', ')');
}
