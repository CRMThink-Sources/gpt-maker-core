import { Injectable } from '@nestjs/common';
import {
  ConversationHistoryRepository,
  type AppendedMessage,
  type HistoryMessage,
  type StoredHistoryMessage,
} from './conversation-history.repository';

/** Mensagens lidas do banco antes do corte por orçamento: teto de custo da consulta. */
const MAX_LOADED = 200;

/** Resultado de ferramenta guardado é truncado a isto (design D4). */
export const TOOL_RESULT_MAX_CHARS = 2000;

/** Resultado de ferramenta da sessão: o mais recente de cada ferramenta (design D6). */
export interface SessionToolResult {
  name: string;
  content: string;
}

/** Linha `TOOL`: `<nome da ferramenta>\n<resultado>`; o nome nunca tem quebra de linha. */
export function toolRowContent(name: string, result: string): string {
  return `${name.replace(/\s+/g, ' ')}\n${result.slice(0, TOOL_RESULT_MAX_CHARS)}`;
}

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
    since: Date | null = null,
  ): Promise<StoredHistoryMessage[]> {
    const newestFirst = await this.repository.recent(tenantId, agentId, dialogKey, MAX_LOADED, {
      since,
    });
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

  /**
   * Grava uma fala do assistente que não veio do modelo (mensagem automática de inatividade, spec
   * agent-inactivity): quando o cliente voltar, o agente sabe o que já foi dito. Sem tokens.
   */
  async appendAssistantNotice(
    tenantId: string,
    agentId: string,
    dialogKey: string,
    content: string,
  ): Promise<void> {
    await this.repository.append(tenantId, agentId, dialogKey, [{ role: 'ASSISTANT', content }]);
  }

  /** Início da sessão atual do diálogo (`null` = sem marca, histórico inteiro). */
  sessionStart(tenantId: string, dialogId: string): Promise<Date | null> {
    return this.repository.sessionStart(tenantId, dialogId);
  }

  /** Última mensagem do agente na sessão atual (contexto da busca de conhecimento); `null` se não há. */
  async lastAssistantMessage(
    tenantId: string,
    agentId: string,
    dialogKey: string,
    since: Date | null = null,
  ): Promise<string | null> {
    const [row] = await this.repository.recent(tenantId, agentId, dialogKey, 1, {
      since,
      roles: ['ASSISTANT'],
    });
    return row?.content ?? null;
  }

  /** A sessão atual já tem alguma mensagem? Sem ela, é a primeira mensagem da sessão. */
  async hasMessages(
    tenantId: string,
    agentId: string,
    dialogKey: string,
    since: Date | null = null,
  ): Promise<boolean> {
    const rows = await this.repository.recent(tenantId, agentId, dialogKey, 1, { since });
    return rows.length > 0;
  }

  /** Resultados de ferramenta da sessão, só o mais recente por ferramenta, do mais novo ao mais antigo. */
  async loadToolResults(
    tenantId: string,
    agentId: string,
    dialogKey: string,
    since: Date | null = null,
  ): Promise<SessionToolResult[]> {
    const rows = await this.repository.recent(tenantId, agentId, dialogKey, MAX_LOADED, {
      since,
      roles: ['TOOL'],
    });
    const seen = new Set<string>();
    const results: SessionToolResult[] = [];
    for (const row of rows) {
      const split = row.content.indexOf('\n');
      const name = split === -1 ? row.content : row.content.slice(0, split);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      results.push({ name, content: split === -1 ? '' : row.content.slice(split + 1) });
    }
    return results;
  }

  append(
    tenantId: string,
    agentId: string,
    dialogKey: string,
    messages: HistoryMessage[],
  ): Promise<AppendedMessage[]> {
    return this.repository.append(tenantId, agentId, dialogKey, messages);
  }

  /** Nome do contato do diálogo (`dialogId` sem o prefixo do tenant). */
  saveContactName(
    tenantId: string,
    agentId: string,
    dialogId: string,
    name: string,
  ): Promise<void> {
    return this.repository.saveContactName(tenantId, agentId, dialogId, name);
  }
}
