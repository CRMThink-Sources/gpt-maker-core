import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { DB, type Database } from '../../shared/database/database.module';
import { agent, aiModel } from '../../shared/database/schema/index';
import {
  lacksTools,
  OpenRouterChatClient,
  OpenRouterChatError,
  type ChatMessage,
  type ChatCompletion,
  type ChatToolCall,
} from '../models';
import {
  KNOWLEDGE_PROVIDER,
  noKnowledge,
  type KnowledgeLookup,
  type KnowledgeProvider,
  type KnowledgeSource,
} from '../knowledge';
import {
  approxTokens,
  ConversationHistoryService,
  toolRowContent,
} from './conversation-history.service';
import { EngineLimits } from './engine-limits';
import { EngineError } from './engine.errors';
import { MediaProcessor, type ProcessedMedia } from './media/media-processor';
import type { ConversationEngine, EngineInput, EngineReply } from './engine.types';
import type { GapReason, TraceRoundView } from '@gptmaker/contracts';
import { EMPTY_AFTER_TOOL_NUDGE, EMPTY_AFTER_TOOL_REPLY, emptyReplyStep } from './empty-reply';
import { CallPayloadRepository } from './call-payload.repository';
import { EngineFailureRepository } from './engine-failure.repository';
import { failureReasonOf, failureTools, newSink, type CallSink } from './model-rounds';
import {
  ENGINE_GAP_RECORDER,
  ENGINE_TOOLBOX,
  GAP_MAX_PER_RESPONSE,
  GAP_TOOL_NAME,
  noTools,
  type EngineToolbox,
  type GapRecorder,
  type ToolOffer,
  type ToolRunResult,
  type ToolTrace,
} from './internal-extensions';
import { applyReplySettings, buildSystemPrompt, type PromptAgent } from './internal-prompt';
import { ResponseTraceRepository } from './response-trace.repository';
import { buildKnowledgeQuery } from './knowledge-query';
import { markSnippets, takeImages } from './snippet-images';
import { buildTraceBlobs, type PromptSent } from './response-trace';

/** Contexto assumido quando o catálogo não informa o tamanho (comum a modelos baratos). */
const DEFAULT_CONTEXT_TOKENS = 32_000;
const IMAGE_MARKER = '[o cliente enviou uma imagem]';
/** A busca de conhecimento não precisa de um documento inteiro para achar os trechos. */
const MAX_QUERY_CHARS = 2_000;
const NO_MEDIA: ProcessedMedia = { blocks: [], costUsd: 0, audioSeconds: 0 };
/** Resposta que foi só imagem, como fica no histórico. */
const IMAGE_ONLY_REPLY = '[imagem enviada ao cliente]';
/** Ferramenta que o motor executa sozinho na primeira mensagem da sessão (spec agent-engine-tools). */
const CLIENT_LOOKUP_TOOL = 'consultar_cliente';

/** Consulta do cliente feita pelo motor antes do modelo: a chamada e o que a ferramenta devolveu. */
interface PreLookup {
  call: ChatToolCall;
  ran: ToolRunResult;
}

/**
 * Motor próprio sobre o OpenRouter (spec internal-engine, design D7): prompt do agente, histórico
 * do diálogo, imagem, áudio e documento recebidos e laço de ciclos de ferramenta. Nunca chama o
 * GPTMaker. Erros do chat sobem como `OpenRouterChatError` e seguem a regra de retry da fila.
 */
@Injectable()
export class InternalEngine implements ConversationEngine {
  private readonly logger = new Logger(InternalEngine.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly history: ConversationHistoryService,
    private readonly chat: OpenRouterChatClient,
    private readonly limits: EngineLimits,
    @Inject(ENV) private readonly env: Env,
    @Optional()
    @Inject(KNOWLEDGE_PROVIDER)
    private readonly knowledge: KnowledgeProvider = noKnowledge,
    @Optional() @Inject(ENGINE_TOOLBOX) private readonly toolbox: EngineToolbox = noTools,
    @Optional() private readonly traces?: ResponseTraceRepository,
    @Optional() private readonly failures?: EngineFailureRepository,
    @Optional() private readonly payloads?: CallPayloadRepository,
    @Optional() private readonly media?: MediaProcessor,
    /** Grava as lacunas que o modelo registrou (spec agent-unanswered-questions). */
    @Optional() @Inject(ENGINE_GAP_RECORDER) private readonly gaps?: GapRecorder,
  ) {}

  async reply(input: EngineInput, now = new Date()): Promise<EngineReply | null> {
    const typed = input.text.trim();
    // A primeira imagem vai ao modelo como imagem; o resto vira texto.
    const image = input.attachments.find((item) => item.kind === 'image') ?? null;
    const files = input.attachments.filter((item) => item !== image);
    if (!typed && !input.attachments.length) return null;

    const { row, model } = await this.load(input);
    const promptAgent: PromptAgent = {
      name: row.name,
      type: row.type,
      communicationType: row.communicationType,
      behavior: row.behavior,
      jobName: row.jobName,
      jobSite: row.jobSite,
      jobDescription: row.jobDescription,
      settings: row.settings as PromptAgent['settings'],
    };

    // Antes de qualquer chamada ao modelo: estourar o limite não custa tokens nem derruba o resto.
    const admission = await this.limits.admit(
      { id: row.id, tenantId: row.tenantId, settings: promptAgent.settings },
      input.contextId,
      input.messageId,
      now,
    );
    if (!admission.allowed) {
      this.logger.warn(
        { messageId: input.messageId, agentId: input.agentId, notice: admission.notice !== null },
        'limite diário do motor interno atingido',
      );
      return admission.notice
        ? { message: admission.notice, handoff: admission.handoff, billable: false }
        : null;
    }

    // Depois do limite: estourado, não se paga transcrição nem OCR.
    let media = NO_MEDIA;
    if (files.length && this.media) {
      try {
        media = await this.media.process(files, input.messageId);
      } catch (error) {
        this.rememberFailure(input, error, newSink(false));
        throw error;
      }
    }
    const text = [typed, ...media.blocks].filter(Boolean).join('\n\n');
    if (!text && !image) return null;

    // Só a sessão atual do diálogo vale (spec internal-engine): o Bitrix reaproveita o diálogo ao
    // reabrir a conversa. Sem marca (diálogo antigo ou teste do agente), o histórico inteiro.
    const since = await this.sessionStart(input);
    // A busca nunca derruba a resposta (falha vira resposta sem trechos). Só o texto do cliente
    // vira pergunta: imagem sem legenda não tem o que buscar. Mensagem curta leva a última pergunta
    // do agente como contexto (design D1); a falha em lê-la apenas a dispensa.
    const lastAgent = text
      ? await this.history
          .lastAssistantMessage(input.tenantId, input.agentId, input.contextId, since)
          .catch((error: unknown) => {
            // Só a categoria: a conversa nunca vai para o log.
            this.logger.warn(
              { agentId: input.agentId, err: error instanceof Error ? error.name : 'UNKNOWN' },
              'última mensagem do agente não lida; a busca segue sem contexto',
            );
            return null;
          })
      : null;
    // Com `offers` vêm também os nomes que o cliente usa nas instruções (guia do prompt).
    // Modelo gravado como sem suporte a ferramentas não recebe `registrar_lacuna` (spec agent-engine-tools).
    const toolInput: EngineInput = model.lacksTools ? { ...input, modelLacksTools: true } : input;
    const offered: ToolOffer[] = this.toolbox.offers
      ? await this.toolbox.offers(toolInput)
      : (await this.toolbox.definitions(toolInput)).map((tool) => ({ tool }));
    const tools = offered.map((offer) => offer.tool);
    // A ferramenta de lacuna não liga o guia de ferramentas nem a regra de resultado no prompt:
    // só as ferramentas do cliente (intenções, CRM, MCP) contam como "tem ferramentas".
    const ownTools = tools.filter((tool) => tool.function.name !== GAP_TOOL_NAME);
    const gapTool = ownTools.length !== tools.length;
    // A consulta do cliente roda junto com a busca de conhecimento: não soma latência.
    const [found, preLookup] = await Promise.all([
      this.knowledge.search({
        tenantId: input.tenantId,
        agentId: input.agentId,
        text: buildKnowledgeQuery(text.slice(0, MAX_QUERY_CHARS), lastAgent),
      }),
      this.lookupClientFirst(input, ownTools, since),
    ]);
    const toolLabels = offered.map((offer) => ({
      name: offer.tool.function.name,
      ...(offer.label ? { label: offer.label } : {}),
    }));
    const known = ownTools.length
      ? await this.history.loadToolResults(input.tenantId, input.agentId, input.contextId, since)
      : [];
    const marked = markSnippets(found.snippets, found.sources ?? []);
    const system = buildSystemPrompt(
      promptAgent,
      now,
      marked.snippets,
      ownTools.length > 0,
      known,
      toolLabels,
      marked.images.size > 0,
      gapTool,
    );
    const userText = text || IMAGE_MARKER;

    const outputReserve = this.env.ENGINE_MAX_OUTPUT_TOKENS;
    const budget =
      (model.contextLength ?? DEFAULT_CONTEXT_TOKENS) -
      outputReserve -
      approxTokens(system) -
      approxTokens(userText);
    const past = await this.history.load(
      input.tenantId,
      input.agentId,
      input.contextId,
      budget,
      since,
    );

    const messages: ChatMessage[] = [
      { role: 'system', content: system },
      ...past.map((m): ChatMessage =>
        m.role === 'USER'
          ? { role: 'user', content: m.content }
          : { role: 'assistant', content: m.content },
      ),
    ];
    const sink = newSink(
      this.env.ENGINE_CALL_PAYLOAD_ENABLED === true && input.source === 'channel',
    );
    let completion: Awaited<ReturnType<InternalEngine['converse']>>;
    try {
      completion = await this.converse(
        model.openrouterModelId,
        messages,
        image ? { text: userText, imageUrl: image.url } : { text: userText },
        tools.length ? tools : undefined,
        input,
        sink,
        preLookup,
      );
    } catch (error) {
      this.rememberFailure(input, error, sink);
      throw error;
    }

    const { text: answer, images } = takeImages(completion.content ?? '', marked.images);
    const message = applyReplySettings(answer, promptAgent);
    if (!message && !images.length) {
      this.logger.warn(
        {
          messageId: input.messageId,
          agentId: input.agentId,
          finishReason: completion.finishReason,
        },
        'o modelo respondeu vazio também na nova tentativa',
      );
      const empty = new OpenRouterChatError('INVALID_RESPONSE', 'o modelo respondeu vazio');
      this.rememberFailure(input, empty, sink);
      throw empty;
    }

    const saved = await this.history.append(input.tenantId, input.agentId, input.contextId, [
      { role: 'USER', content: userText, inputTokens: approxTokens(userText) },
      // Só o que terminou bem, truncado e sem argumentos (design D4): o modelo vê o resultado nas
      // próximas mensagens da sessão e não repete a consulta.
      ...completion.toolResults.map((r) => ({
        role: 'TOOL' as const,
        content: toolRowContent(r.name, r.content),
      })),
      {
        role: 'ASSISTANT',
        content: answer || IMAGE_ONLY_REPLY,
        outputTokens: completion.usage.completionTokens,
      },
    ]);
    // Só conversa real: o teste do agente não deixa rastro nem nome (spec agent-response-trace).
    if (input.source === 'channel') {
      this.rememberPayloads(input, sink);
      const assistant = saved.find((m) => m.role === 'ASSISTANT');
      if (assistant) {
        // O prompt como foi enviado (spec internal-engine, design D3): montado uma vez por resposta.
        const sent: PromptSent = {
          system,
          model: model.openrouterModelId,
          maxTokens: outputReserve,
          historyMessages: past.length,
          tools: tools.map((tool) => tool.function.name),
        };
        this.rememberTrace(
          input,
          assistant.id,
          found.sources ?? [],
          completion.toolTraces,
          sent,
          found.lookup ?? null,
          sink.rounds,
        );
      }
      this.rememberContact(input);
      if (assistant) {
        this.rememberGaps(
          input,
          assistant.id,
          completion.gaps,
          found.lookup ?? null,
          found.sources,
        );
      }
    }
    return {
      message,
      ...(images.length && { images }),
      usage: {
        ...completion.usage,
        ...(found.usage && {
          embeddingTokens: found.usage.tokens,
          embeddingCostUsd: found.usage.costUsd,
        }),
        ...(media.blocks.length && {
          mediaCostUsd: media.costUsd,
          audioSeconds: media.audioSeconds,
        }),
      },
    };
  }

  /**
   * Falha da mensagem (spec engine-call-trace): só conversa real, sem esperar e sem mudar o erro
   * que segue para o consumidor. Grava códigos e números; nunca texto, argumento nem a mensagem do
   * erro. Falha ao gravar vira só log técnico.
   */
  private rememberFailure(input: EngineInput, error: unknown, sink: CallSink): void {
    this.rememberPayloads(input, sink);
    const failures = this.failures;
    if (!failures || input.source !== 'channel') return;
    Promise.resolve()
      .then(() =>
        failures.record({
          tenantId: input.tenantId,
          agentId: input.agentId,
          dialogKey: input.contextId,
          messageId: input.messageId,
          reason: failureReasonOf(error),
          rounds: sink.rounds,
          tools: failureTools(sink.tools),
        }),
      )
      .catch((writeError: unknown) => {
        this.logger.warn(
          { agentId: input.agentId, err: writeError },
          'falha da resposta não gravada',
        );
      });
  }

  /**
   * Conteúdo das chamadas ao modelo (spec engine-call-payload): só com a gravação ligada, sem
   * esperar e sem mudar o resultado da mensagem. Falha ao gravar vira só log, sem o conteúdo.
   */
  private rememberPayloads(input: EngineInput, sink: CallSink): void {
    const payloads = this.payloads;
    const calls = sink.recorder?.calls;
    if (!payloads || !calls?.length) return;
    Promise.resolve()
      .then(() => payloads.saveAll(input.tenantId, input.agentId, input.messageId, calls))
      .catch((error: unknown) => {
        this.logger.warn(
          { agentId: input.agentId, err: error instanceof Error ? error.name : 'UNKNOWN' },
          'conteúdo das chamadas ao modelo não gravado',
        );
      });
  }

  /**
   * Rastro da resposta para a janela de conversas (spec agent-response-trace, design D2): sem
   * esperar e sem derrubar a resposta, como o registro de ferramenta. Falha vira só log técnico,
   * sem o conteúdo, e não se repete em laço.
   */
  private rememberTrace(
    input: EngineInput,
    assistantMessageId: string,
    sources: readonly KnowledgeSource[],
    tools: readonly ToolTrace[],
    prompt: PromptSent,
    lookup: KnowledgeLookup | null,
    rounds: TraceRoundView[],
  ): void {
    const traces = this.traces;
    if (!traces) return;
    Promise.resolve()
      .then(() =>
        traces.record({
          tenantId: input.tenantId,
          agentId: input.agentId,
          dialogKey: input.contextId,
          assistantMessageId,
          messageId: input.messageId,
          ...buildTraceBlobs(sources, tools, prompt),
          knowledgeLookup: lookup,
          rounds,
        }),
      )
      .catch((error: unknown) => {
        this.logger.warn({ agentId: input.agentId, err: error }, 'rastro da resposta não gravado');
      });
  }

  /**
   * Lacunas que o modelo registrou nesta resposta (spec agent-unanswered-questions, design D3):
   * gravadas depois de a resposta ser salva, sem esperar e sem derrubar a resposta. O motivo vem da
   * busca na base, nunca do modelo. Falha vira só log técnico, sem a pergunta, e não se repete.
   */
  private rememberGaps(
    input: EngineInput,
    assistantMessageId: string,
    questions: readonly string[],
    lookup: KnowledgeLookup | null,
    sources: readonly KnowledgeSource[] | undefined,
  ): void {
    const gaps = this.gaps;
    const prefix = `${input.tenantId}:`;
    if (!gaps || questions.length === 0 || !input.contextId.startsWith(prefix)) return;
    const withMatches = lookup ? lookup.empty === null : (sources?.length ?? 0) > 0;
    const reason: GapReason = withMatches ? 'BUSCA_FRACA' : 'SEM_CONTEUDO';
    Promise.resolve()
      .then(() =>
        gaps.record({
          tenantId: input.tenantId,
          agentId: input.agentId,
          dialogId: input.contextId.slice(prefix.length),
          messageId: assistantMessageId,
          questions: [...new Set(questions)].slice(0, GAP_MAX_PER_RESPONSE),
          reason,
        }),
      )
      .catch((error: unknown) => {
        this.logger.warn(
          { agentId: input.agentId, err: error instanceof Error ? error.name : 'UNKNOWN' },
          'lacuna da resposta não gravada',
        );
      });
  }

  /**
   * Nome do contato do diálogo (spec agent-chats, design D9): o mais recente vence e um nome
   * ausente nunca apaga o já conhecido. Mesmo padrão do rastro: sem esperar, falha só em log.
   */
  private rememberContact(input: EngineInput): void {
    const name = input.chatName?.trim().slice(0, 200);
    const prefix = `${input.tenantId}:`;
    if (!name || !input.contextId.startsWith(prefix)) return;
    Promise.resolve()
      .then(() =>
        this.history.saveContactName(
          input.tenantId,
          input.agentId,
          input.contextId.slice(prefix.length),
          name,
        ),
      )
      .catch((error: unknown) => {
        this.logger.warn({ agentId: input.agentId, err: error }, 'nome do contato não gravado');
      });
  }

  /**
   * Na primeira mensagem da sessão de uma conversa real, o motor consulta o cliente do diálogo sem
   * esperar o modelo (spec agent-engine-tools, "Consulta do cliente na primeira mensagem"). Só roda
   * se a ferramenta é oferecida, ou seja, o agente tem acesso ao CRM. Nunca lança: falha, limite ou
   * leitura do histórico que não deu certo apenas dispensam a consulta, e o modelo segue podendo
   * chamar a ferramenta.
   */
  private async lookupClientFirst(
    input: EngineInput,
    tools: readonly { function: { name: string } }[],
    since: Date | null,
  ): Promise<PreLookup | null> {
    if (input.source !== 'channel') return null;
    if (!tools.some((tool) => tool.function.name === CLIENT_LOOKUP_TOOL)) return null;
    try {
      const started = await this.history.hasMessages(
        input.tenantId,
        input.agentId,
        input.contextId,
        since,
      );
      if (started) return null;
      const call: ChatToolCall = {
        id: `pre_${input.messageId}`,
        type: 'function',
        function: { name: CLIENT_LOOKUP_TOOL, arguments: '{}' },
      };
      return { call, ran: await this.toolbox.run(call, input) };
    } catch (error: unknown) {
      this.logger.warn(
        { agentId: input.agentId, err: error instanceof Error ? error.name : 'UNKNOWN' },
        'consulta do cliente na primeira mensagem não feita; a resposta segue sem ela',
      );
      return null;
    }
  }

  /**
   * Chama o chat e, se o modelo pedir ferramentas, executa e devolve o resultado, até o máximo de
   * ciclos. Imagem recusada pelo modelo (sem suporte a visão) refaz a chamada só com o texto.
   */
  private async converse(
    model: string,
    base: ChatMessage[],
    user: { text: string; imageUrl?: string },
    tools: Parameters<OpenRouterChatClient['complete']>[0]['tools'],
    input: EngineInput,
    sink: CallSink,
    pre: PreLookup | null = null,
  ): Promise<
    ChatCompletion & {
      toolResults: { name: string; content: string }[];
      toolTraces: ToolTrace[];
      /** Perguntas que o modelo registrou com `registrar_lacuna` nesta resposta. */
      gaps: string[];
    }
  > {
    const toolResults: { name: string; content: string }[] = [];
    const gaps: string[] = [];
    // Acumula no `sink` do chamador: se a mensagem falhar, o que já rodou vai ao registro da falha.
    const toolTraces = sink.tools;
    let withImage = user.imageUrl !== undefined;
    const userMessage = (): ChatMessage =>
      withImage
        ? {
            role: 'user',
            content: [
              { type: 'text', text: user.text },
              { type: 'image_url', image_url: { url: user.imageUrl! } },
            ],
          }
        : { role: 'user', content: user.text };

    const messages: ChatMessage[] = [...base, userMessage()];
    const userIndex = messages.length - 1;
    // Consulta feita pelo motor: entra como se o modelo a tivesse pedido e já respondida. Só com
    // sucesso (`reusable`); sem ele o modelo não vê nada e pode pedir a ferramenta por conta própria.
    if (pre) {
      if (pre.ran.trace) toolTraces.push(pre.ran.trace);
      if (pre.ran.reusable) {
        toolResults.push({ name: pre.call.function.name, content: pre.ran.content });
        messages.push(
          { role: 'assistant', content: null, tool_calls: [pre.call] },
          { role: 'tool', tool_call_id: pre.call.id, content: pre.ran.content },
        );
      }
    }
    // Resposta vazia (comum em modelo de raciocínio que gasta o teto pensando): uma nova tentativa
    // com o dobro do teto e raciocínio curto, antes de a mensagem seguir para a DLQ.
    let emptyRetried = false;
    // Etapa da próxima chamada ao provedor, para o rastro das chamadas ao modelo.
    let roundStep: TraceRoundView['step'] = 'first';
    let maxTokens = this.env.ENGINE_MAX_OUTPUT_TOKENS;
    let reasoningEffort: 'low' | undefined;
    const total = { promptTokens: 0, completionTokens: 0, reportedCostUsd: null as number | null };
    for (let round = 0; round <= this.env.ENGINE_MAX_TOOL_ROUNDS; round++) {
      let result: ChatCompletion;
      const callStarted = Date.now();
      const request = { model, messages, tools, maxTokens, reasoningEffort };
      // A request é congelada agora: `messages` muda a cada rodada (spec engine-call-payload).
      const capture = sink.recorder?.open(request);
      try {
        result = await this.chat.complete(request);
      } catch (error) {
        capture?.failed(error instanceof OpenRouterChatError ? error.kind : 'UNKNOWN');
        if (withImage && error instanceof OpenRouterChatError && error.kind === 'VALIDATION') {
          // Modelo sem visão: responde ao texto em vez de falhar a conversa inteira.
          this.logger.warn(
            { messageId: input.messageId },
            'modelo recusou a imagem; seguindo só com o texto',
          );
          withImage = false;
          messages[userIndex] = userMessage();
          round--;
          continue;
        }
        // Chamada que falhou também aparece na lista, para o conteúdo dela ser aberto.
        sink.rounds.push({
          step: roundStep,
          finishReason: 'error',
          promptTokens: 0,
          completionTokens: 0,
          durationMs: Date.now() - callStarted,
          toolCalls: 0,
          ...(capture && { callIndex: capture.index }),
        });
        if (
          round === 0 &&
          tools?.length &&
          error instanceof OpenRouterChatError &&
          error.kind === 'VALIDATION'
        ) {
          // Só a ferramenta de lacuna: o modelo que recusa `tools` segue sem ela, como antes de
          // existir (o registro é um extra, não pode tirar o agente do ar).
          if (tools.every((tool) => tool.function.name === GAP_TOOL_NAME)) {
            this.logger.warn(
              { messageId: input.messageId, agentId: input.agentId },
              'modelo recusou a ferramenta de lacuna; seguindo sem ferramentas',
            );
            tools = undefined;
            round--;
            continue;
          }
          // Já sem imagem e ainda recusado: o catálogo não diz quais modelos aceitam `tools`.
          // Só vale no primeiro ciclo (depois dele o modelo já aceitou as ferramentas). Erro
          // permanente: a conversa segue a um atendente, sem débito (design D8).
          this.logger.warn(
            { messageId: input.messageId, agentId: input.agentId, err: error.message },
            'modelo recusou a requisição com ferramentas',
          );
          // O motivo real do provedor segue na mensagem: nem todo 4xx é falta de suporte a tools.
          throw new EngineError(
            'NOT_CONFIGURED',
            `o provedor recusou a requisição: ${error.message}`,
          );
        }
        throw error;
      }
      capture?.done(result);
      sink.rounds.push({
        step: roundStep,
        finishReason: result.finishReason ?? null,
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
        durationMs: Date.now() - callStarted,
        toolCalls: result.toolCalls.length,
        ...(capture && { callIndex: capture.index }),
      });
      total.promptTokens += result.usage.promptTokens;
      total.completionTokens += result.usage.completionTokens;
      if (result.usage.reportedCostUsd !== null) {
        total.reportedCostUsd = (total.reportedCostUsd ?? 0) + result.usage.reportedCostUsd;
      }
      if (result.toolCalls.length === 0) {
        if (!result.content?.trim()) {
          const toolRanOk = toolTraces.some((trace) => trace.outcome === 'ok');
          const step = emptyReplyStep(emptyRetried, toolRanOk);
          if (step === 'retry' || step === 'retry_with_nudge') {
            emptyRetried = true;
            roundStep = step === 'retry_with_nudge' ? 'retry_nudge' : 'retry';
            maxTokens *= 2;
            reasoningEffort = 'low';
            this.logger.warn(
              {
                messageId: input.messageId,
                agentId: input.agentId,
                finishReason: result.finishReason,
                completionTokens: result.usage.completionTokens,
                nudge: step === 'retry_with_nudge',
              },
              'o modelo respondeu vazio; tentando de novo com mais espaço e raciocínio curto',
            );
            // A ação já foi feita: o modelo é lembrado de responder ao cliente (não gravado).
            if (step === 'retry_with_nudge') {
              messages.push({ role: 'user', content: EMPTY_AFTER_TOOL_NUDGE });
            }
            round--;
            continue;
          }
          if (step === 'fallback') {
            // Sem conteúdo da conversa em log: só ids e os nomes das ferramentas que rodaram.
            this.logger.warn(
              {
                messageId: input.messageId,
                agentId: input.agentId,
                finishReason: result.finishReason,
                tools: toolTraces.map((trace) => trace.name),
              },
              'o modelo respondeu vazio depois das ferramentas; entregue a resposta neutra',
            );
            sink.rounds.push({
              step: 'plan_b',
              finishReason: null,
              promptTokens: 0,
              completionTokens: 0,
              durationMs: 0,
              toolCalls: 0,
            });
            return {
              ...result,
              content: EMPTY_AFTER_TOOL_REPLY,
              usage: total,
              toolResults,
              toolTraces,
              gaps,
            };
          }
        }
        return { ...result, usage: total, toolResults, toolTraces, gaps };
      }

      messages.push({ role: 'assistant', content: result.content, tool_calls: result.toolCalls });
      for (const call of result.toolCalls) {
        const ran = await this.toolbox.run(call, input);
        if (ran.reusable) toolResults.push({ name: call.function.name, content: ran.content });
        if (ran.trace) toolTraces.push(ran.trace);
        if (ran.gap) gaps.push(ran.gap.question);
        messages.push({ role: 'tool', tool_call_id: call.id, content: ran.content });
      }
      roundStep = 'tool_followup';
    }
    throw new EngineError(
      'NOT_READY',
      `o modelo excedeu ${this.env.ENGINE_MAX_TOOL_ROUNDS} ciclos de ferramenta sem responder`,
    );
  }

  /** `tenantId:dialogId` no canal; o teste do agente tem contexto próprio e nenhuma sessão. */
  private sessionStart(input: EngineInput): Promise<Date | null> {
    const prefix = `${input.tenantId}:`;
    if (input.source !== 'channel' || !input.contextId.startsWith(prefix)) {
      return Promise.resolve(null);
    }
    return this.history.sessionStart(input.tenantId, input.contextId.slice(prefix.length));
  }

  private async load(input: EngineInput) {
    const [found] = await this.db
      .select({ agent, model: aiModel })
      .from(agent)
      .innerJoin(aiModel, eq(aiModel.id, agent.modelId))
      // Sempre pelo tenant do diálogo: o agente de outro tenant nunca é lido (D9).
      .where(and(eq(agent.id, input.agentId), eq(agent.tenantId, input.tenantId)))
      .limit(1);
    if (!found)
      throw new EngineError('NOT_CONFIGURED', 'Agente não encontrado para o motor interno');
    const { model } = found;
    if (model.provider !== 'openrouter' || !model.openrouterModelId) {
      throw new EngineError('NOT_CONFIGURED', 'O modelo do agente não é do motor interno');
    }
    return {
      row: found.agent,
      model: {
        openrouterModelId: model.openrouterModelId,
        contextLength: model.contextLength,
        lacksTools: lacksTools(model),
      },
    };
  }
}
