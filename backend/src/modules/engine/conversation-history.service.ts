import { Injectable } from '@nestjs/common';
import {
  ConversationHistoryRepository,
  type HistoryMessage,
  type StoredHistoryMessage,
} from './conversation-history.repository';

/** Mensagens lidas do banco antes do corte por orçamento: teto de custo da consulta. */
const MAX_LOADED = 200;

/** Contagem aproximada por caracteres (design D6): sem dependência de tokenizador. */
export function approxTokens(text: string): number {
  return Math.ceil(text.length / 4) + 4;
}

/**
 * Histórico do motor interno por `(tenantId, agentId, dialogKey)`. O GPTMaker guarda o dele; aqui
 * o histórico é nosso (spec internal-engine, "Histórico próprio"), cifrado e com retenção.
 */
@Injectable()
export class ConversationHistoryService {
  constructor(private readonly repository: ConversationHistoryRepository) {}

  /**
   * Mensagens mais recentes que cabem em `tokenBudget`, em ordem cronológica. O corte nunca deixa
   * uma resposta sem a pergunta que a originou: começa sempre numa mensagem do usuário.
   */
  async load(
    tenantId: string,
    agentId: string,
    dialogKey: string,
    tokenBudget: number,
  ): Promise<StoredHistoryMessage[]> {
    const newestFirst = await this.repository.recent(tenantId, agentId, dialogKey, MAX_LOADED);
    const kept: StoredHistoryMessage[] = [];
    let used = 0;
    for (const message of newestFirst) {
      const cost = approxTokens(message.content);
      if (used + cost > tokenBudget) break;
      used += cost;
      kept.push(message);
    }
    kept.reverse();
    const firstUser = kept.findIndex((m) => m.role === 'USER');
    return firstUser === -1 ? [] : kept.slice(firstUser);
  }

  append(
    tenantId: string,
    agentId: string,
    dialogKey: string,
    messages: HistoryMessage[],
  ): Promise<void> {
    return this.repository.append(tenantId, agentId, dialogKey, messages);
  }
}
