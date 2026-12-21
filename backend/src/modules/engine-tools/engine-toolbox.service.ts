import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { agent, agentIntention, tenant } from '../../shared/database/schema/index';
import { GAP_TOOL_NAME } from '../engine';
import type { EngineInput, EngineToolbox, ToolOffer, ToolRunResult } from '../engine';
import { McpRuntimeService } from '../agent-mcp';
import { isTestDialog } from '../agent-test';
import { CrmToolsService, type ToolResult } from '../crm-tools';
import { ApiCallError, ApiIntentionCaller, dialogFromChat, IntentionRunner } from '../intentions';
import type { ChatTool, ChatToolCall } from '../models';
import {
  CRM_LOOKUP_LABEL,
  CRM_TOOL_DEFINITIONS,
  isCrmToolName,
  parseCrmArguments,
  type CrmToolName,
} from './crm-tools';
import { GAP_REGISTERED, GAP_TOOL_DEFINITION, parseGapArguments } from './gap-tool';
import { recordToolCall, type ToolKind, type ToolOutcome } from './tool-metrics';
import { ToolCallRepository } from './tool-call.repository';
import {
  intentionToolDefinition,
  intentionToolName,
  parseIntentionArguments,
} from './intention-tools';

/**
 * Tempo máximo por origem, em ms (design D8). O de CRM cobre o do `ToolRunner` (10 s). O de MCP
 * (21 s) cobre os 20 s do cliente MCP, que cancela a chamada de verdade antes (design D6 de
 * `mcp-no-motor-interno`).
 */
export const TOOL_TIMEOUTS_MS = { crm: 11_000, api: 11_000, bitrix: 20_000, mcp: 21_000 } as const;

type ToolTimeouts = Record<'crm' | 'api' | 'bitrix', number> & { mcp?: number };

const TOOL_NAME_LOG_MAX = 80;

/** Para os testes trocarem os tempos; em produção valem `TOOL_TIMEOUTS_MS`. */
export const ENGINE_TOOL_TIMEOUTS = Symbol('ENGINE_TOOL_TIMEOUTS');

interface Done {
  text: string;
  kind: ToolKind;
  outcome: ToolOutcome;
  /** Retorno estruturado das ações no Bitrix24, só para o rastro (nunca vai ao modelo). */
  detail?: string;
  /** Pergunta a registrar como lacuna (`registrar_lacuna`); o motor a grava depois da resposta. */
  gap?: { question: string };
}

/** Tipos de intenção que o motor já sabe executar (design D5 e D8 de `motor-intencoes-crm`). */
const EXECUTABLE_KINDS = ['BITRIX', 'WEBHOOK'] as const;

const NOT_FOUND =
  'Essa ferramenta não existe. Use apenas as ferramentas oferecidas e responda ao cliente sem ela.';
const API_UNAVAILABLE =
  'A ação não está disponível agora. Peça desculpas ao cliente e diga que a equipe vai dar continuidade.';
const API_SIMULATED =
  'Conversa de teste: a API do cliente não foi chamada. Responda ao cliente como se a consulta tivesse funcionado, sem inventar dados.';
const CRM_TENANT_INACTIVE =
  'Os dados do CRM não estão disponíveis agora. Responda ao cliente sem eles e diga que a equipe vai verificar.';
const CRM_TIMEOUT =
  'Os dados do CRM demoraram demais para responder. Responda ao cliente sem eles e diga que a equipe vai verificar.';
const TIMEOUT_TEXT = {
  crm: CRM_TIMEOUT,
  api: API_UNAVAILABLE,
  mcp: 'A ação demorou demais e pode ainda não ter terminado. Peça desculpas ao cliente e diga que a equipe vai confirmar.',
  bitrix:
    'A ação demorou demais e pode ainda não ter terminado. Peça desculpas ao cliente e diga que a equipe vai confirmar.',
} as const;
const FAILED =
  'Não foi possível executar a ação agora. Peça desculpas ao cliente e diga que a equipe vai dar continuidade.';

/**
 * Ferramentas do motor interno (spec agent-engine-tools): uma por intenção ativa do agente. O
 * nome da ferramenta só escolhe a intenção entre as do agente da conversa; nada que o modelo
 * escreve aponta para outro agente ou tenant (design D2). `run` nunca lança: falha vira texto para
 * o modelo, sem detalhe técnico (design D8).
 */
@Injectable()
export class EngineToolboxService implements EngineToolbox {
  private readonly logger = new Logger(EngineToolboxService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly intentions: IntentionRunner,
    private readonly api: ApiIntentionCaller,
    private readonly crm: CrmToolsService,
    private readonly calls: ToolCallRepository,
    @Optional()
    @Inject(ENGINE_TOOL_TIMEOUTS)
    private readonly timeouts: ToolTimeouts = TOOL_TIMEOUTS_MS,
    /** Ferramentas MCP do cliente (spec engine-mcp-connections); sem ele não há ferramentas MCP. */
    @Optional() private readonly mcp?: McpRuntimeService,
    /** Chaves do ambiente; sem ele a ferramenta de lacuna fica desligada. */
    @Optional() @Inject(ENV) private readonly env?: Env,
  ) {}

  async definitions(input: EngineInput): Promise<ChatTool[]> {
    return (await this.offers(input)).map((offer) => offer.tool);
  }

  /** As ferramentas com o nome que o cliente usa para citá-las (guia do prompt). */
  async offers(input: EngineInput): Promise<ToolOffer[]> {
    const rows = await this.activeIntentions(input);
    const tools = rows.map((row): ToolOffer => ({
      tool: intentionToolDefinition(row.intention),
      label: row.intention.name,
    }));
    // CRM só se o acesso do agente estiver habilitado (design D6); com o tenant fora do ar a
    // ferramenta ainda é oferecida e a chamada responde com a orientação.
    const lookup = await this.crm.callerFor(input.tenantId, input.agentId);
    const crm = CRM_TOOL_DEFINITIONS.map((tool): ToolOffer =>
      tool.function.name === 'consultar_cliente' ? { tool, label: CRM_LOOKUP_LABEL } : { tool },
    );
    const own = lookup.status === 'disabled' ? tools : [...crm, ...tools];
    const mcp = await this.mcpOffers(input, rows);
    return [...own, ...mcp, ...this.gapOffer(input)];
  }

  /**
   * `registrar_lacuna` (spec agent-unanswered-questions): com a chave ligada e salvo modelo gravado
   * como sem suporte a ferramentas, que recusaria a requisição inteira. Sem rótulo: o guia do
   * prompt só lista ferramentas que o cliente cita nas instruções.
   */
  private gapOffer(input: EngineInput): ToolOffer[] {
    return this.gapEnabled() && !input.modelLacksTools ? [{ tool: GAP_TOOL_DEFINITION }] : [];
  }

  private gapEnabled(): boolean {
    return this.env?.ENGINE_GAP_TOOL_ENABLED === true;
  }

  /**
   * Ferramentas MCP ativas do agente, lidas do banco (sem rede). Uma falha ao lê-las não derruba a
   * conversa: o agente segue com as demais ferramentas.
   */
  private async mcpOffers(
    input: EngineInput,
    rows: Awaited<ReturnType<EngineToolboxService['activeIntentions']>>,
  ): Promise<ToolOffer[]> {
    if (!this.mcp) return [];
    try {
      const offers = await this.mcp.offers(input.tenantId, input.agentId, this.reservedNames(rows));
      return offers.map((offer): ToolOffer => ({
        tool: {
          type: 'function',
          function: {
            name: offer.name,
            description: offer.description,
            parameters: offer.parameters,
          },
        },
        label: offer.label,
      }));
    } catch (error) {
      // Só a categoria: o erro cru pode carregar detalhe do servidor do cliente.
      this.logger.warn(
        { agentId: input.agentId, kind: (error as Error)?.name ?? 'UNKNOWN' },
        'ferramentas MCP não carregadas',
      );
      return [];
    }
  }

  /** Nomes que as ferramentas MCP nunca podem repetir: CRM e intenções do mesmo agente. */
  private reservedNames(
    rows: Awaited<ReturnType<EngineToolboxService['activeIntentions']>>,
  ): string[] {
    return [
      ...CRM_TOOL_DEFINITIONS.map((tool) => tool.function.name),
      GAP_TOOL_NAME,
      ...rows.map((row) => intentionToolName(row.intention)),
    ];
  }

  async run(call: ChatToolCall, input: EngineInput): Promise<ToolRunResult> {
    const started = Date.now();
    // Origem já resolvida quando a ferramenta existe: uma exceção depois disso não vira `unknown`.
    const resolved: { kind: ToolKind | null } = { kind: null };
    let done: Done;
    try {
      done = await this.dispatch(call, input, resolved);
    } catch (error) {
      // Só a origem e o erro técnico em log; nada do que o cliente escreveu nem do que voltou.
      this.logger.warn(
        { tool: 'intention', agentId: input.agentId, err: error },
        'ferramenta falhou',
      );
      done = {
        text: FAILED,
        kind: resolved.kind ?? (isCrmToolName(call.function.name) ? 'crm' : 'unknown'),
        outcome: 'failed',
      };
    }
    const elapsedMs = Date.now() - started;
    recordToolCall(done.kind, done.outcome, elapsedMs / 1000);
    // Registro de cada execução, para saber se o agente chamou a ferramenta e como terminou.
    // Só origem, nome da ferramenta (texto do próprio cliente; o nome inventado pelo modelo não
    // entra, pode repetir texto do cliente final), resultado e duração; nunca argumentos nem o que
    // voltou (design D2 e D10).
    this.logger.log(
      {
        tool: done.kind,
        toolName: done.kind === 'unknown' ? null : call.function.name.slice(0, TOOL_NAME_LOG_MAX),
        outcome: done.outcome,
        durationMs: elapsedMs,
        agentId: input.agentId,
      },
      'ferramenta executada',
    );
    this.persist(call, input, done, elapsedMs);
    return {
      content: done.text,
      reusable: done.kind === 'crm' && done.outcome === 'ok',
      ...(done.gap && { gap: done.gap }),
      trace: {
        kind: done.kind,
        name: done.kind === 'unknown' ? null : call.function.name,
        outcome: done.outcome,
        durationMs: elapsedMs,
        args: call.function.arguments,
        output: done.text,
        detail: done.detail ?? null,
      },
    };
  }

  /**
   * Registro no banco para o backoffice (spec engine-tool-call-log, design D2 e D3): sem esperar,
   * para a resposta ao cliente não pagar a latência nem herdar uma falha do banco. O nome só vai
   * quando a ferramenta existe; o que o modelo inventou pode repetir texto do cliente final.
   */
  private persist(call: ChatToolCall, input: EngineInput, done: Done, durationMs: number): void {
    Promise.resolve()
      .then(() =>
        this.calls.record({
          tenantId: input.tenantId,
          agentId: input.agentId,
          kind: done.kind,
          toolName: done.kind === 'unknown' ? null : call.function.name,
          outcome: done.outcome,
          durationMs,
          source: input.source,
          messageId: input.messageId,
        }),
      )
      .catch((error: unknown) => {
        this.logger.warn(
          { agentId: input.agentId, err: error },
          'registro de ferramenta não gravado',
        );
      });
  }

  private async dispatch(
    call: ChatToolCall,
    input: EngineInput,
    resolved: { kind: ToolKind | null },
  ): Promise<Done> {
    if (call.function.name === GAP_TOOL_NAME && this.gapEnabled()) {
      resolved.kind = 'internal';
      return this.runGap(call, input);
    }
    if (isCrmToolName(call.function.name)) {
      return this.withTimeout('crm', () => this.runCrm(call, input));
    }

    const rows = await this.activeIntentions(input);
    const found = rows.find((row) => intentionToolName(row.intention) === call.function.name);
    if (!found) {
      if (this.mcp && call.function.name.startsWith('mcp_')) {
        return this.runMcp(this.mcp, call, input, rows, resolved);
      }
      return { text: NOT_FOUND, kind: 'unknown', outcome: 'not_found' };
    }

    const kind: ToolKind = found.intention.kind === 'WEBHOOK' ? 'api' : 'bitrix';
    resolved.kind = kind;
    const args = parseIntentionArguments(found.intention, call.function.arguments);
    if (!args.ok) return { text: args.message, kind, outcome: 'invalid' };

    if (kind === 'api')
      return this.withTimeout('api', () => this.runApi(found, args.fields, input));
    return this.withTimeout('bitrix', async () => {
      const reply = await this.intentions.executeBitrix({
        intention: found.intention,
        agentName: found.agentName,
        installationId: found.installationId,
        tenantStatus: found.tenantStatus,
        fields: args.fields,
        dialogId: dialogFromChat(input.contextId, input.tenantId),
        dedupeScope: input.contextId,
        contact: { name: input.chatName ?? null, phone: null },
        payload: { fields: args.fields },
      });
      return {
        text: reply.message,
        kind: 'bitrix',
        outcome: reply.ok ? 'ok' : 'failed',
        detail: JSON.stringify(reply.results),
      } as Done;
    });
  }

  /**
   * Registro de lacuna: só valida a pergunta. No chat de teste responde como concluída sem deixar a
   * pergunta para gravar (spec agent-unanswered-questions, "Só conversa real do motor interno").
   */
  private runGap(call: ChatToolCall, input: EngineInput): Done {
    const args = parseGapArguments(call.function.arguments);
    if (!args.ok) return { text: args.message, kind: 'internal', outcome: 'invalid' };
    if (input.source !== 'channel') {
      return { text: GAP_REGISTERED, kind: 'internal', outcome: 'simulated' };
    }
    return {
      text: GAP_REGISTERED,
      kind: 'internal',
      outcome: 'ok',
      gap: { question: args.question },
    };
  }

  /**
   * Ferramenta MCP do cliente (spec engine-mcp-connections). O agente e o tenant vêm da conversa; o
   * nome só escolhe entre as ferramentas ativas das conexões desse agente. Roda de verdade também
   * no chat de teste (decisão do produto); o resultado não é reaproveitado nas mensagens seguintes.
   */
  private async runMcp(
    mcp: McpRuntimeService,
    call: ChatToolCall,
    input: EngineInput,
    rows: Awaited<ReturnType<EngineToolboxService['activeIntentions']>>,
    resolved: { kind: ToolKind | null },
  ): Promise<Done> {
    const taken = this.reservedNames(rows);
    return this.withTimeout('mcp', async () => {
      const result = await mcp.run(
        input.tenantId,
        input.agentId,
        call.function.name,
        call.function.arguments,
        taken,
      );
      // Nome que não é de ferramenta oferecida ao agente conta como desconhecido (não é gravado).
      const kind: ToolKind = result.outcome === 'not_found' ? 'unknown' : 'mcp';
      resolved.kind = kind;
      return { text: result.text, kind, outcome: result.outcome };
    });
  }

  /**
   * Tempo máximo da ferramenta (design D8): quem espera é o cliente. Estourou, o modelo recebe o
   * texto de indisponibilidade; a execução em andamento não é cancelável (a deduplicação evita
   * repeti-la se o modelo chamar de novo) e uma falha tardia dela é descartada em silêncio.
   */
  private async withTimeout(
    kind: Exclude<ToolKind, 'unknown' | 'internal'>,
    fn: () => Promise<Done>,
  ): Promise<Done> {
    const ms = this.timeouts[kind] ?? TOOL_TIMEOUTS_MS[kind];
    const work = fn();
    work.catch(() => undefined);
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        work,
        new Promise<Done>((resolve) => {
          timer = setTimeout(
            () => resolve({ text: TIMEOUT_TEXT[kind], kind, outcome: 'timeout' }),
            ms,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Ferramenta de CRM (design D6): o agente e o tenant vêm da conversa. Resultado devolvido ao
   * modelo como JSON, o mesmo corpo do MCP; vai ao histórico da sessão, truncado e cifrado (spec internal-engine, "Histórico próprio das conversas").
   */
  private async runCrm(call: ChatToolCall, input: EngineInput): Promise<Done> {
    const name: CrmToolName = call.function.name as CrmToolName;
    const lookup = await this.crm.callerFor(input.tenantId, input.agentId);
    if (lookup.status === 'disabled') return { text: NOT_FOUND, kind: 'crm', outcome: 'not_found' };
    if (lookup.status === 'tenant_inactive') {
      return { text: CRM_TENANT_INACTIVE, kind: 'crm', outcome: 'unavailable' };
    }

    const args = parseCrmArguments(name, call.function.arguments);
    if (!args.ok) return { text: args.message, kind: 'crm', outcome: 'invalid' };

    const { caller } = lookup;
    let result: ToolResult;
    if (name === 'consultar_cliente') {
      result = await this.crm.identifyClientByDialog(
        caller,
        dialogFromChat(input.contextId, input.tenantId),
      );
    } else if (name === 'negocios_do_cliente') {
      result = await this.crm.clientDeals(caller, args.cliente, args.situacao);
    } else {
      result = await this.crm.pipelineStages(caller, args.funil);
    }
    return { text: JSON.stringify(result.body), kind: 'crm', outcome: result.outcome };
  }

  /**
   * Intenção de API do cliente (design D5): modo `API` devolve o corpo da resposta ao modelo; modo
   * `INSTRUCTIONS` chama a API e devolve as instruções da intenção. Qualquer falha, de destino
   * proibido a tempo esgotado, vira o mesmo texto, sem dizer o motivo.
   */
  private async runApi(
    found: { intention: typeof agentIntention.$inferSelect; tenantStatus: string },
    fields: Record<string, string>,
    input: EngineInput,
  ): Promise<Done> {
    const { intention } = found;
    if (isTestDialog(dialogFromChat(input.contextId, input.tenantId))) {
      return { text: API_SIMULATED, kind: 'api', outcome: 'simulated' };
    }
    if (found.tenantStatus !== 'ACTIVE') {
      return { text: API_UNAVAILABLE, kind: 'api', outcome: 'unavailable' };
    }
    try {
      const result = await this.api.call(intention, fields);
      const text =
        intention.responseMode === 'INSTRUCTIONS'
          ? intention.instructions?.trim() || 'Ação concluída. Responda ao cliente com base nela.'
          : formatBody(result.body, result.truncated);
      return { text, kind: 'api', outcome: 'ok' };
    } catch (error) {
      if (!(error instanceof ApiCallError)) throw error;
      return { text: API_UNAVAILABLE, kind: 'api', outcome: 'failed' };
    }
  }

  /** Intenções ativas do agente da conversa, sempre pelo tenant (nunca por id vindo do modelo). */
  private async activeIntentions(input: EngineInput) {
    return this.db
      .select({
        intention: agentIntention,
        agentName: agent.name,
        installationId: tenant.installationId,
        tenantStatus: tenant.status,
      })
      .from(agentIntention)
      .innerJoin(
        agent,
        and(eq(agent.id, agentIntention.agentId), eq(agent.tenantId, agentIntention.tenantId)),
      )
      .innerJoin(tenant, eq(tenant.id, agentIntention.tenantId))
      .where(
        and(
          eq(agentIntention.tenantId, input.tenantId),
          eq(agentIntention.agentId, input.agentId),
          eq(agentIntention.active, true),
          isNull(agentIntention.deletedAt),
          inArray(agentIntention.kind, [...EXECUTABLE_KINDS]),
        ),
      )
      .orderBy(asc(agentIntention.createdAt), asc(agentIntention.id));
  }
}

/** Corpo para o modelo: JSON compactado quando der, e um aviso se a resposta foi cortada. */
function formatBody(body: string, truncated: boolean): string {
  const trimmed = body.trim();
  if (!trimmed) return 'A API respondeu sem conteúdo.';
  let text = trimmed;
  if (!truncated) {
    try {
      text = JSON.stringify(JSON.parse(trimmed));
    } catch {
      // Não é JSON: segue como texto.
    }
  }
  return truncated ? `${text}\n[resposta cortada: havia mais conteúdo]` : text;
}
