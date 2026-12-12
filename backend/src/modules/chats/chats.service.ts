import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { failureCategory } from '@gptmaker/contracts';
import type {
  KnowledgeLookupView,
  ChatDialogPage,
  ChatDialogsQuery,
  ChatFailureView,
  ChatMessagePage,
  ChatMessagesQuery,
  AdminResponseTraceView,
  CallPayloadView,
  PromptSentView,
  ResponseTraceView,
  ResponseUsageView,
  TraceKnowledgeView,
  TraceRoundView,
} from '@gptmaker/contracts';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { DomainError } from '../../shared/http/api-exception.filter';
import { isTestDialog } from '../agent-test';
import {
  CallPayloadRepository,
  EngineFailureRepository,
  ResponseTraceRepository,
  parseRounds,
  parseLookup,
  parsePromptBlob,
  parseTraceBlob,
  type StoredTraceKnowledge,
  type StoredTraceTool,
} from '../engine';
import { engineOf } from '../models';
import { noTrace, traceView } from './chat-views';
import { ChatsRepository } from './chats.repository';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const agentNotFound = () =>
  new DomainError('AGENT_NOT_FOUND', 'Agente não encontrado.', HttpStatus.NOT_FOUND);
const chatNotFound = () =>
  new DomainError('CHAT_NOT_FOUND', 'Conversa não encontrada.', HttpStatus.NOT_FOUND);
const failureNotFound = () =>
  new DomainError('FAILURE_NOT_FOUND', 'Falha não encontrada.', HttpStatus.NOT_FOUND);
/** Conteúdo nunca gravado ou já apagado pela retenção: não é erro, a tela explica. */
const EXPIRED: CallPayloadView = {
  expired: true,
  truncated: false,
  errorKind: null,
  request: null,
  response: null,
};
const messageNotFound = () =>
  new DomainError('MESSAGE_NOT_FOUND', 'Mensagem não encontrada.', HttpStatus.NOT_FOUND);

/** Tudo o que a análise por IA lê de uma resposta (spec agent-response-analysis). */
export interface ResponseEvidence {
  /** Resposta do agente analisada. */
  reply: string;
  /** Conversa até a resposta, em ordem cronológica, sem ela. */
  conversation: Array<{ role: 'CUSTOMER' | 'AGENT'; content: string }>;
  /** Falso quando a resposta não tem rastro gravado: não há o que analisar. */
  recorded: boolean;
  /** Prompt enviado ao modelo; nulo nas respostas anteriores ao registro. */
  prompt: PromptSentView | null;
  knowledge: Array<{
    name: string | null;
    distance: number;
    origin?: TraceKnowledgeView['origin'];
    content: string;
  }>;
  tools: Array<{
    kind: string;
    name: string | null;
    outcome: string;
    args: string;
    output: string;
  }>;
  lookup: KnowledgeLookupView | null;
}

/** Quantas mensagens de conversa a análise lê quando o prompt não diz quantas o modelo viu. */
const EVIDENCE_HISTORY_FALLBACK = 10;
const EVIDENCE_HISTORY_MAX = 30;

/**
 * Conversas do agente de motor interno e o rastro de cada resposta (specs agent-chats e
 * agent-response-trace). O mesmo serviço atende o portal (`AppAuth('manage')`) e o backoffice (que
 * audita antes de chamar). Somente leitura. Tudo parte de `tenantId` e `agentId` já validados:
 * nada que venha do cliente aponta para outro tenant (agente de outro tenant responde 404).
 */
@Injectable()
export class ChatsService {
  constructor(
    private readonly repository: ChatsRepository,
    private readonly traces: ResponseTraceRepository,
    private readonly failures: EngineFailureRepository,
    private readonly payloads: CallPayloadRepository,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Confere o agente (404 se não for do tenant, não existir ou estiver removido) e diz se o motor
   * dele guarda conversas aqui. O backoffice a usa antes de auditar.
   */
  async access(tenantId: string, agentId: string): Promise<{ supported: boolean }> {
    if (!UUID.test(agentId)) throw agentNotFound();
    const row = await this.repository.findAgent(tenantId, agentId);
    if (!row) throw agentNotFound();
    return {
      supported: (row.provider ? engineOf({ provider: row.provider }) : 'gptmaker') === 'internal',
    };
  }

  async listDialogs(
    tenantId: string,
    agentId: string,
    query: ChatDialogsQuery,
  ): Promise<ChatDialogPage> {
    const retentionDays = this.env.ENGINE_HISTORY_RETENTION_DAYS;
    const { supported } = await this.access(tenantId, agentId);
    if (!supported) return { supported, retentionDays, items: [], nextCursor: null };

    const page = await this.repository.listDialogs(tenantId, agentId, query.limit, query.cursor);
    const names = await this.repository.contactNames(
      tenantId,
      page.items.map((dialog) => dialog.dialogId),
    );
    return {
      supported,
      retentionDays,
      items: page.items.map((dialog) => ({
        dialogId: dialog.dialogId,
        contactName: names.get(dialog.dialogId) ?? null,
        lastMessageAt: dialog.lastAt.toISOString(),
        messageCount: dialog.messageCount,
      })),
      nextCursor: page.nextCursor,
    };
  }

  async messages(
    tenantId: string,
    agentId: string,
    dialogId: string,
    query: ChatMessagesQuery,
    operator = false,
  ): Promise<ChatMessagePage> {
    const { supported } = await this.access(tenantId, agentId);
    if (!supported || isTestDialog(dialogId)) throw chatNotFound();

    const page = await this.repository.messages(
      tenantId,
      agentId,
      `${tenantId}:${dialogId}`,
      query.limit,
      query.cursor,
    );
    // Primeira página vazia: o diálogo não existe, é de outro tenant ou a retenção o levou.
    if (page.items.length === 0 && !query.cursor) throw chatNotFound();

    const assistantIds = page.items.filter((m) => m.role === 'ASSISTANT').map((m) => m.id);
    // As falhas entram pelo intervalo de tempo da página: [mais antiga, cursor) e, na última
    // página, desde o começo (spec engine-call-trace).
    const oldest = page.items.at(-1)?.createdAt ?? null;
    const [withTrace, names, stored] = await Promise.all([
      this.traces.withTrace(tenantId, agentId, assistantIds),
      this.repository.contactNames(tenantId, [dialogId]),
      this.failures.inRange(
        tenantId,
        agentId,
        `${tenantId}:${dialogId}`,
        page.nextCursor ? oldest : null,
        page.before ? new Date(page.before) : null,
      ),
    ]);
    const failures = stored.map((failure): ChatFailureView => ({
      id: failure.id,
      createdAt: failure.createdAt.toISOString(),
      category: failureCategory(failure.reason),
      handedOff: failure.handedOff,
      // O código, as rodadas e as ferramentas só vão ao backoffice (que já auditou a leitura).
      ...(operator && {
        detail: {
          reason: failure.reason,
          attempts: failure.attempts,
          rounds: failure.rounds,
          tools: failure.tools,
        },
      }),
    }));
    return {
      dialogId,
      contactName: names.get(dialogId) ?? null,
      // A página vem da mais nova para a mais antiga; a tela lê em ordem cronológica.
      items: [...page.items].reverse().map((message) => ({
        id: message.id,
        role: message.role === 'USER' ? 'CUSTOMER' : 'AGENT',
        content: message.content,
        createdAt: message.createdAt.toISOString(),
        hasTrace: withTrace.has(message.id),
      })),
      failures,
      nextCursor: page.nextCursor,
    };
  }

  /**
   * A resposta, a conversa que a precedeu e o rastro completo (inclusive o prompt) para a análise
   * por IA. Uso interno do servidor: o prompt nunca volta ao portal por aqui. Resposta de outro
   * tenant, diálogo de teste ou mensagem que não é do agente respondem 404 como o rastro.
   */
  async evidence(
    tenantId: string,
    agentId: string,
    dialogId: string,
    messageId: string,
  ): Promise<ResponseEvidence> {
    const { view, prompt } = await this.load(tenantId, agentId, dialogId, messageId, true);
    const asked = prompt
      ? Math.min(prompt.historyMessages + 1, EVIDENCE_HISTORY_MAX)
      : EVIDENCE_HISTORY_FALLBACK;
    const found = await this.repository.replyWithContext(
      tenantId,
      agentId,
      `${tenantId}:${dialogId}`,
      messageId,
      asked,
    );
    if (!found) throw messageNotFound();
    return {
      reply: found.reply.content,
      conversation: found.before.map((message) => ({
        role: message.role === 'USER' ? 'CUSTOMER' : 'AGENT',
        content: message.content,
      })),
      recorded: view.recorded,
      prompt,
      knowledge: view.knowledge.map((item) => ({
        name: item.trainingName,
        distance: item.distance,
        ...(item.origin ? { origin: item.origin } : {}),
        content: item.content,
      })),
      tools: view.tools.map((tool) => ({
        kind: tool.kind,
        name: tool.name,
        outcome: tool.outcome,
        args: tool.args,
        output: tool.output,
      })),
      lookup: view.lookup,
    };
  }

  /** Rastro como o portal o lê: nunca inclui o prompt enviado (design D5). */
  async trace(
    tenantId: string,
    agentId: string,
    dialogId: string,
    messageId: string,
  ): Promise<ResponseTraceView> {
    return (await this.load(tenantId, agentId, dialogId, messageId, false)).view;
  }

  /**
   * Rastro com o prompt enviado, só para o backoffice (que audita `agent.chats.view` antes de
   * chamar). Prompt não gravado ou ilegível vira `null`.
   */
  async adminTrace(
    tenantId: string,
    agentId: string,
    dialogId: string,
    messageId: string,
  ): Promise<AdminResponseTraceView> {
    const { view, prompt, usage, rounds } = await this.load(
      tenantId,
      agentId,
      dialogId,
      messageId,
      true,
    );
    return { ...view, prompt, usage, rounds };
  }

  /**
   * Request e response de uma chamada ao modelo de uma resposta (spec engine-call-payload). Só o
   * backoffice a chama, depois de gravar `agent.chats.view`.
   */
  async responseCall(
    tenantId: string,
    agentId: string,
    dialogId: string,
    messageId: string,
    callIndex: number,
  ): Promise<CallPayloadView> {
    const { supported } = await this.access(tenantId, agentId);
    if (!supported || isTestDialog(dialogId)) throw chatNotFound();
    if (!UUID.test(messageId)) throw messageNotFound();
    const belongs = await this.repository.hasAssistantMessage(
      tenantId,
      agentId,
      `${tenantId}:${dialogId}`,
      messageId,
    );
    if (!belongs) throw messageNotFound();
    const stored = await this.traces.findByAssistantMessage(tenantId, agentId, messageId);
    return stored ? this.readCall(tenantId, agentId, stored.messageId, callIndex) : EXPIRED;
  }

  /** O mesmo para uma falha de resposta (ligada pelo `message_id` da mensagem de entrada). */
  async failureCall(
    tenantId: string,
    agentId: string,
    dialogId: string,
    failureId: string,
    callIndex: number,
  ): Promise<CallPayloadView> {
    const { supported } = await this.access(tenantId, agentId);
    if (!supported || isTestDialog(dialogId)) throw chatNotFound();
    if (!UUID.test(failureId)) throw failureNotFound();
    const messageId = await this.failures.messageIdOf(
      tenantId,
      agentId,
      `${tenantId}:${dialogId}`,
      failureId,
    );
    if (!messageId) throw failureNotFound();
    return this.readCall(tenantId, agentId, messageId, callIndex);
  }

  private async readCall(
    tenantId: string,
    agentId: string,
    engineMessageId: string,
    callIndex: number,
  ): Promise<CallPayloadView> {
    if (!Number.isInteger(callIndex) || callIndex < 0) return EXPIRED;
    const found = await this.payloads.find(tenantId, agentId, engineMessageId, callIndex);
    if (!found) return EXPIRED;
    return {
      expired: false,
      truncated: found.truncated,
      errorKind: found.errorKind,
      request: found.request,
      response: found.response,
    };
  }

  private async load(
    tenantId: string,
    agentId: string,
    dialogId: string,
    messageId: string,
    operator: boolean,
  ): Promise<{
    view: ResponseTraceView;
    prompt: PromptSentView | null;
    usage: ResponseUsageView | null;
    rounds: TraceRoundView[] | null;
  }> {
    const { supported } = await this.access(tenantId, agentId);
    if (!supported || isTestDialog(dialogId)) throw chatNotFound();
    if (!UUID.test(messageId)) throw messageNotFound();
    const belongs = await this.repository.hasAssistantMessage(
      tenantId,
      agentId,
      `${tenantId}:${dialogId}`,
      messageId,
    );
    if (!belongs) throw messageNotFound();

    const stored = await this.traces.findByAssistantMessage(tenantId, agentId, messageId, {
      withPrompt: operator,
      withRounds: operator,
    });
    if (!stored) return { view: noTrace(messageId), prompt: null, usage: null, rounds: null };

    const knowledge = parseTraceBlob<StoredTraceKnowledge>(stored.knowledge);
    const trainings = await this.repository.trainings(tenantId, agentId, [
      ...new Set(knowledge.map((item) => item.trainingId)),
    ]);
    // O consumo só vai ao operador (design D3): o portal nem o procura. Sem registro (antes do
    // recurso, teste ou worker ainda não gravou), segue sem ele.
    const usage = operator
      ? await this.repository.usageOf(tenantId, agentId, stored.messageId)
      : null;
    return {
      view: traceView(
        messageId,
        {
          knowledge,
          tools: parseTraceBlob<StoredTraceTool>(stored.tools),
          lookup: parseLookup(stored.knowledgeLookup),
        },
        trainings,
      ),
      prompt: operator && stored.prompt ? parsePromptBlob(stored.prompt) : null,
      usage,
      rounds: operator ? parseRounds(stored.rounds) : null,
    };
  }
}
