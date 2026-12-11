import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import type { TraceRoundView } from '@gptmaker/contracts';
import type { KnowledgeLookup } from '../knowledge';
import { DB, type Database } from '../../shared/database/database.module';
import { engineResponseTrace } from '../../shared/database/schema/index';

export interface ResponseTraceEntry {
  tenantId: string;
  agentId: string;
  dialogKey: string;
  assistantMessageId: string;
  /** A mesma chave do evento de uso (`engine_usage`). */
  messageId: string;
  /** JSON já truncado (ver `response-trace.ts`); a coluna o cifra. */
  knowledge: string;
  tools: string;
  /** JSON do prompt enviado, já truncado; ausente quando o motor não o informou. */
  prompt?: string;
  /** Resultado da busca de conhecimento (só números e o motivo; sem cifra). */
  knowledgeLookup?: KnowledgeLookup | null;
  /** Chamadas ao modelo desta resposta (só números e códigos; sem cifra). */
  rounds?: TraceRoundView[];
}

export interface StoredResponseTrace {
  assistantMessageId: string;
  /** A chave do evento de uso (`engine_usage`); só para o serviço ligar os dois, nunca vai à tela. */
  messageId: string;
  knowledge: string;
  tools: string;
  /** Só vem quando a leitura pediu `withPrompt`; nulo se não foi gravado. */
  prompt?: string | null;
  /** JSON como veio do banco; quem lê valida com `parseLookup`. */
  knowledgeLookup: unknown;
  /** Só vem quando a leitura pediu `withRounds` (backoffice); nulo se não foi gravado. */
  rounds?: unknown;
}

/**
 * Acesso à tabela `engine_response_trace` (spec agent-response-trace). Toda leitura carrega o
 * `tenantId` e o `agentId`; o conteúdo volta em claro (a coluna decifra) e nunca vai a log.
 */
@Injectable()
export class ResponseTraceRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async record(entry: ResponseTraceEntry): Promise<void> {
    await this.db.insert(engineResponseTrace).values(entry);
  }

  /**
   * O prompt enviado só é lido (e decifrado) com `withPrompt`: o portal nunca o pede, então a
   * coluna nem sai do banco para ele (design D5).
   */
  async findByAssistantMessage(
    tenantId: string,
    agentId: string,
    assistantMessageId: string,
    options: { withPrompt?: boolean; withRounds?: boolean } = {},
  ): Promise<StoredResponseTrace | null> {
    const [row] = await this.db
      .select({
        assistantMessageId: engineResponseTrace.assistantMessageId,
        messageId: engineResponseTrace.messageId,
        knowledge: engineResponseTrace.knowledge,
        tools: engineResponseTrace.tools,
        knowledgeLookup: engineResponseTrace.knowledgeLookup,
        ...(options.withPrompt && { prompt: engineResponseTrace.prompt }),
        ...(options.withRounds && { rounds: engineResponseTrace.rounds }),
      })
      .from(engineResponseTrace)
      .where(
        and(
          eq(engineResponseTrace.tenantId, tenantId),
          eq(engineResponseTrace.agentId, agentId),
          eq(engineResponseTrace.assistantMessageId, assistantMessageId),
        ),
      );
    return row ?? null;
  }

  /** Quais destas mensagens do assistente têm rastro gravado (sem decifrar nada). */
  async withTrace(
    tenantId: string,
    agentId: string,
    assistantMessageIds: string[],
  ): Promise<Set<string>> {
    if (assistantMessageIds.length === 0) return new Set();
    const rows = await this.db
      .select({ id: engineResponseTrace.assistantMessageId })
      .from(engineResponseTrace)
      .where(
        and(
          eq(engineResponseTrace.tenantId, tenantId),
          eq(engineResponseTrace.agentId, agentId),
          inArray(engineResponseTrace.assistantMessageId, assistantMessageIds),
        ),
      );
    return new Set(rows.map((row) => row.id));
  }
}
