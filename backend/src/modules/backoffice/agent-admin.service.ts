import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  AGENT_USAGE_MAX_DAYS,
  type AdminAgentFunction,
  AdminAgentIntention,
  type AdminAgentTraining,
  type AdminAgentToolCalls,
  type AdminAgentToolCallsQuery,
  type AdminAgentUsage,
  type AdminAgentUsageQuery,
  type AdminAgentView,
  type ChatDialogPage,
  type ChatDialogsQuery,
  type ChatMessagePage,
  type ChatMessagesQuery,
  type AdminResponseTraceView,
  type CallPayloadView,
} from '@gptmaker/contracts';
import { and, asc, eq, gte, isNull, lt, ne, sql } from 'drizzle-orm';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { DB, type Database } from '../../shared/database/database.module';
import {
  agent,
  agentFunctionConfig,
  agentFunctionTemplate,
  agentFunctionTemplateVersion,
  agentIntention,
  aiModel,
  creditLedger,
  engineUsage,
  responseAnalysis,
  training,
} from '../../shared/database/schema/index';
import { DomainError } from '../../shared/http/api-exception.filter';
import { ChatsService } from '../chats';
import { ToolCallRepository } from '../engine-tools';
import { engineOf, PricingSettingsService } from '../models';
import { buildAgentUsage, buildAnalysisUsage } from './agent-usage';
import { AuditService } from './audit.service';

const DAY_MS = 86_400_000;
/** Período padrão do uso, em dias, quando a consulta não informa `from`. */
const DEFAULT_USAGE_DAYS = 30;
/** Dias de uso, de entrada e de crédito, contados no horário de Brasília (onde o operador olha). */
const TZ = 'America/Sao_Paulo';
/** Literal no SQL (não parâmetro): select e group by precisam ter a mesma expressão. */
const TZ_SQL = sql.raw(`'${TZ}'`);

const notFound = () =>
  new DomainError('AGENT_NOT_FOUND', 'Agente não encontrado.', HttpStatus.NOT_FOUND);

/** Nome do documento ou só o domínio do site: nunca a URL inteira (pode levar credenciais). */
function trainingSource(row: { documentName: string | null; url: string | null }): string | null {
  if (row.documentName) return row.documentName;
  if (!row.url) return null;
  try {
    return new URL(row.url).hostname;
  } catch {
    return null;
  }
}

const brazilDate = (date: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(date);

/**
 * Visão do agente no backoffice (spec agent-admin-view): somente leitura. A ficha entrega
 * conteúdo do cliente, então grava `agent.view` na auditoria ANTES de responder e falha se não
 * conseguir (design D2); o uso só traz números e não audita.
 */
@Injectable()
export class AgentAdminService {
  private readonly logger = new Logger(AgentAdminService.name);
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly pricing: PricingSettingsService,
    private readonly toolCallRepository: ToolCallRepository,
    private readonly chats: ChatsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Agente do tenant da rota; qualquer outro caso é 404 sem distinguir (regra do projeto). */
  private async find(tenantId: string, agentId: string) {
    const [row] = await this.db
      .select({
        agent,
        model: aiModel.displayName,
        provider: aiModel.provider,
        supportsTools: aiModel.supportsTools,
      })
      .from(agent)
      .leftJoin(aiModel, eq(aiModel.id, agent.modelId))
      .where(and(eq(agent.id, agentId), eq(agent.tenantId, tenantId), ne(agent.status, 'DELETED')));
    if (!row) throw notFound();
    return row;
  }

  /**
   * Leitura de conversas: confere o agente (404) e grava `agent.chats.view` ANTES de ler o
   * conteúdo; sem a auditoria nada é entregue (503). Só ids na auditoria, nunca nome nem texto.
   */
  private async auditChats(
    tenantId: string,
    agentId: string,
    operatorId: string,
    after: Record<string, string> | null,
  ): Promise<void> {
    await this.chats.access(tenantId, agentId);
    try {
      await this.audit.record({
        actorId: operatorId,
        action: 'agent.chats.view',
        entityType: 'agent',
        entityId: agentId,
        tenantId,
        after,
      });
    } catch (error) {
      this.logger.error(
        { err: error, agentId, operatorId },
        'auditoria agent.chats.view não gravada',
      );
      throw new DomainError(
        'AUDIT_UNAVAILABLE',
        'Não foi possível registrar o acesso na auditoria; a conversa não foi exibida. Tente novamente.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  async chatDialogs(
    tenantId: string,
    agentId: string,
    operatorId: string,
    query: ChatDialogsQuery,
  ): Promise<ChatDialogPage> {
    await this.auditChats(tenantId, agentId, operatorId, null);
    return this.chats.listDialogs(tenantId, agentId, query);
  }

  async chatMessages(
    tenantId: string,
    agentId: string,
    operatorId: string,
    dialogId: string,
    query: ChatMessagesQuery,
  ): Promise<ChatMessagePage> {
    await this.auditChats(tenantId, agentId, operatorId, { dialogId });
    return this.chats.messages(tenantId, agentId, dialogId, query, true);
  }

  async chatTrace(
    tenantId: string,
    agentId: string,
    operatorId: string,
    dialogId: string,
    messageId: string,
  ): Promise<AdminResponseTraceView> {
    await this.auditChats(tenantId, agentId, operatorId, { dialogId, messageId });
    return this.chats.adminTrace(tenantId, agentId, dialogId, messageId);
  }

  async chatResponseCall(
    tenantId: string,
    agentId: string,
    operatorId: string,
    dialogId: string,
    messageId: string,
    callIndex: number,
  ): Promise<CallPayloadView> {
    await this.auditChats(tenantId, agentId, operatorId, { dialogId, messageId });
    return this.chats.responseCall(tenantId, agentId, dialogId, messageId, callIndex);
  }

  async chatFailureCall(
    tenantId: string,
    agentId: string,
    operatorId: string,
    dialogId: string,
    failureId: string,
    callIndex: number,
  ): Promise<CallPayloadView> {
    await this.auditChats(tenantId, agentId, operatorId, { dialogId, failureId });
    return this.chats.failureCall(tenantId, agentId, dialogId, failureId, callIndex);
  }

  async view(tenantId: string, agentId: string, operatorId: string): Promise<AdminAgentView> {
    const { agent: row, model, provider, supportsTools } = await this.find(tenantId, agentId);
    try {
      await this.audit.record({
        actorId: operatorId,
        action: 'agent.view',
        entityType: 'agent',
        entityId: agentId,
        tenantId,
      });
    } catch (error) {
      // Sem o conteúdo lido: só o agente e o operador, para a infra enxergar a falha.
      this.logger.error({ err: error, agentId, operatorId }, 'auditoria agent.view não gravada');
      throw new DomainError(
        'AUDIT_UNAVAILABLE',
        'Não foi possível registrar o acesso na auditoria; o conteúdo do agente não foi exibido. Tente novamente.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const [trainings, intentions, functions] = await Promise.all([
      this.db
        .select()
        .from(training)
        .where(
          and(
            eq(training.agentId, agentId),
            eq(training.tenantId, tenantId),
            isNull(training.deletedAt),
          ),
        )
        .orderBy(asc(training.createdAt)),
      this.db
        .select()
        .from(agentIntention)
        .where(
          and(
            eq(agentIntention.agentId, agentId),
            eq(agentIntention.tenantId, tenantId),
            isNull(agentIntention.deletedAt),
          ),
        )
        .orderBy(asc(agentIntention.name)),
      this.db
        .select({
          templateCode: agentFunctionTemplate.code,
          templateName: agentFunctionTemplate.name,
          version: agentFunctionTemplateVersion.version,
          mode: agentFunctionConfig.mode,
          publicationStatus: agentFunctionConfig.publicationStatus,
        })
        .from(agentFunctionConfig)
        .innerJoin(
          agentFunctionTemplate,
          eq(agentFunctionTemplate.id, agentFunctionConfig.templateId),
        )
        .leftJoin(
          agentFunctionTemplateVersion,
          eq(agentFunctionTemplateVersion.id, agentFunctionConfig.versionId),
        )
        .where(
          and(eq(agentFunctionConfig.agentId, agentId), eq(agentFunctionConfig.tenantId, tenantId)),
        ),
    ]);

    const activeIntentions = intentions.filter((i) => i.active).length;

    return {
      id: row.id,
      tenantId: row.tenantId,
      name: row.name,
      type: row.type,
      communicationType: row.communicationType,
      engine: provider ? engineOf({ provider }) : 'gptmaker',
      gptmakerAgentId: row.gptmakerAgentId,
      model,
      // Mesma regra do portal (spec agent-engine-tools): só modelo que se sabe sem ferramentas.
      toolsWarning: supportsTools === false && activeIntentions > 0 ? { activeIntentions } : null,
      status: row.status,
      inactiveReason: row.inactiveReason,
      behavior: row.behavior,
      jobName: row.jobName,
      jobSite: row.jobSite,
      jobDescription: row.jobDescription,
      businessHours: row.businessHours ?? null,
      outOfHoursMessage: row.outOfHoursMessage,
      outOfHoursTransfer: row.outOfHoursTransfer,
      settings: row.settings,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      trainings: trainings.map((t): AdminAgentTraining => ({
        id: t.id,
        type: t.type,
        status: t.status,
        source: trainingSource(t),
        tags: t.tags,
        expiresAt: t.expiresAt?.toISOString() ?? null,
        managed: t.managed,
        createdAt: t.createdAt.toISOString(),
      })),
      intentions: intentions.map((i): AdminAgentIntention => ({
        id: i.id,
        name: i.name,
        kind: i.kind,
        whenToUse: i.whenToUse,
        active: i.active,
        managed: i.managed,
      })),
      functions: functions satisfies AdminAgentFunction[],
    };
  }

  /** Período em dias de Brasília: sem `to` vale hoje, sem `from` valem os últimos 30 dias. */
  private resolvePeriod(query: { from?: string; to?: string }): { from: string; to: string } {
    const to = query.to ?? brazilDate(new Date());
    const from =
      query.from ??
      new Date(Date.parse(to) - (DEFAULT_USAGE_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
    // O contrato só confere o teto quando `from` e `to` vêm juntos; aqui vale também com padrões.
    const span = (Date.parse(to) - Date.parse(from)) / DAY_MS;
    if (span < 0 || span >= AGENT_USAGE_MAX_DAYS) {
      throw new DomainError(
        'INVALID_USAGE_PERIOD',
        `Período inválido: use datas em ordem e no máximo ${AGENT_USAGE_MAX_DAYS} dias.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return { from, to };
  }

  async usage(
    tenantId: string,
    agentId: string,
    query: AdminAgentUsageQuery,
  ): Promise<AdminAgentUsage> {
    const { provider } = await this.find(tenantId, agentId);
    const settings = await this.pricing.values();
    const { from, to } = this.resolvePeriod(query);
    const rates = { usdBrl: settings.usdBrl, creditValueBrl: settings.creditValueBrl };
    const header = { from, to, ...rates };

    if ((provider ? engineOf({ provider }) : 'gptmaker') !== 'internal') {
      return {
        measured: false,
        ...header,
        ...buildAgentUsage({ ...header, usage: [], credits: [], rates }),
        analyses: buildAnalysisUsage({ analyses: [], credits: [], rates }),
      };
    }

    // Janela em dias de Brasília: [from 00:00, to+1 00:00).
    const start = sql`(${from}::date)::timestamp at time zone ${TZ_SQL}`;
    const end = sql`((${to}::date + 1))::timestamp at time zone ${TZ_SQL}`;
    const usageDay = sql<string>`to_char((${engineUsage.createdAt} at time zone ${TZ_SQL})::date, 'YYYY-MM-DD')`;
    const creditDay = sql<string>`to_char((${creditLedger.createdAt} at time zone ${TZ_SQL})::date, 'YYYY-MM-DD')`;

    const analysisDay = sql<string>`to_char((${responseAnalysis.createdAt} at time zone ${TZ_SQL})::date, 'YYYY-MM-DD')`;
    const [usage, credits, analyses, analysisCredits] = await Promise.all([
      this.db
        .select({
          date: usageDay,
          source: engineUsage.source,
          responses: sql<number>`count(*)::int`,
          promptTokens: sql<number>`coalesce(sum(${engineUsage.promptTokens}), 0)::int`,
          completionTokens: sql<number>`coalesce(sum(${engineUsage.completionTokens}), 0)::int`,
          costUsd: sql<string>`coalesce(sum(${engineUsage.estimatedCostUsd}), 0)`,
        })
        .from(engineUsage)
        .where(
          and(
            eq(engineUsage.tenantId, tenantId),
            eq(engineUsage.agentId, agentId),
            gte(engineUsage.createdAt, start),
            lt(engineUsage.createdAt, end),
          ),
        )
        .groupBy(usageDay, engineUsage.source),
      // Só conversa real (`message`): o teste (`test_message`) não rende crédito à margem. Estorno,
      // ajuste e expiração ficam fora de propósito: a margem é da resposta, não do resultado financeiro.
      this.db
        .select({
          date: creditDay,
          credits: sql<number>`coalesce(-sum(${creditLedger.amount}), 0)::int`,
        })
        .from(creditLedger)
        .where(
          and(
            eq(creditLedger.tenantId, tenantId),
            eq(creditLedger.agentId, agentId),
            eq(creditLedger.type, 'DEBIT'),
            eq(creditLedger.refType, 'message'),
            gte(creditLedger.createdAt, start),
            lt(creditLedger.createdAt, end),
          ),
        )
        .groupBy(creditDay),
      // Análises por IA de respostas: custo informado pelo provedor (nulo fica de fora da soma).
      this.db
        .select({
          date: analysisDay,
          analyses: sql<number>`count(*)::int`,
          partial: sql<number>`count(*) filter (where ${responseAnalysis.partial})::int`,
          truncated: sql<number>`count(*) filter (where ${responseAnalysis.truncated})::int`,
          withoutCost: sql<number>`count(*) filter (where ${responseAnalysis.reportedCostUsd} is null)::int`,
          promptTokens: sql<number>`coalesce(sum(${responseAnalysis.promptTokens}), 0)::int`,
          completionTokens: sql<number>`coalesce(sum(${responseAnalysis.completionTokens}), 0)::int`,
          costUsd: sql<string>`coalesce(sum(${responseAnalysis.reportedCostUsd}), 0)`,
        })
        .from(responseAnalysis)
        .where(
          and(
            eq(responseAnalysis.tenantId, tenantId),
            eq(responseAnalysis.agentId, agentId),
            gte(responseAnalysis.createdAt, start),
            lt(responseAnalysis.createdAt, end),
          ),
        )
        .groupBy(analysisDay),
      // O que o razão debitou pelas análises (o fato), não o valor gravado na linha.
      this.db
        .select({
          date: creditDay,
          credits: sql<number>`coalesce(-sum(${creditLedger.amount}), 0)::int`,
        })
        .from(creditLedger)
        .where(
          and(
            eq(creditLedger.tenantId, tenantId),
            eq(creditLedger.agentId, agentId),
            eq(creditLedger.type, 'DEBIT'),
            eq(creditLedger.refType, 'response_analysis'),
            gte(creditLedger.createdAt, start),
            lt(creditLedger.createdAt, end),
          ),
        )
        .groupBy(creditDay),
    ]);

    return {
      measured: true,
      ...header,
      ...buildAgentUsage({
        ...header,
        usage: usage.map((u) => ({ ...u, costUsd: Number(u.costUsd) })),
        credits,
        rates,
      }),
      analyses: buildAnalysisUsage({
        analyses: analyses.map((a) => ({ ...a, costUsd: Number(a.costUsd) })),
        credits: analysisCredits,
        rates,
      }),
    };
  }

  /**
   * Chamadas de ferramenta do agente (spec agent-admin-view, "Chamadas de ferramenta"): só
   * metadados, então não grava `agent.view`. Agente do GPTMaker não registra ferramentas.
   */
  async toolCalls(
    tenantId: string,
    agentId: string,
    query: AdminAgentToolCallsQuery,
  ): Promise<AdminAgentToolCalls> {
    const { provider } = await this.find(tenantId, agentId);
    const { from, to } = this.resolvePeriod(query);
    const retentionDays = this.env.ENGINE_TOOL_CALL_RETENTION_DAYS;
    if ((provider ? engineOf({ provider }) : 'gptmaker') !== 'internal') {
      return { measured: false, retentionDays, from, to, summary: [], items: [], nextCursor: null };
    }

    // Janela em dias de Brasília: [from 00:00, to+1 00:00), a mesma do uso.
    const [window] = await this.db
      .select({
        start: sql<Date>`(${from}::date)::timestamp at time zone ${TZ_SQL}`,
        end: sql<Date>`((${to}::date + 1))::timestamp at time zone ${TZ_SQL}`,
      })
      .from(sql`(select 1) as one`);
    const filter = {
      tenantId,
      agentId,
      from: new Date(window!.start),
      to: new Date(window!.end),
      kind: query.kind,
      outcome: query.outcome,
      source: query.source,
    };
    const [summary, page] = await Promise.all([
      this.toolCallRepository.summary(filter),
      this.toolCallRepository.list(filter, query.limit, query.cursor),
    ]);
    return {
      measured: true,
      retentionDays,
      from,
      to,
      // O banco guarda texto; os conjuntos fechados vêm do próprio motor (design D1).
      summary: summary as AdminAgentToolCalls['summary'],
      items: page.items.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })) as AdminAgentToolCalls['items'],
      nextCursor: page.nextCursor,
    };
  }
}
