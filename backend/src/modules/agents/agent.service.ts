import { createHash, randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AgentSettings,
  agentTypeSchema,
  type AgentView,
  type AvailableModel,
  communicationTypeSchema,
  MODEL_LACKS_TOOLS,
  agentProvisionSchema,
  type AgentProvisionInput,
  unsupportedFeaturesOf,
  updateAgentSchema,
  type UpdateAgentInput,
} from '@gptmaker/contracts';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type Redis from 'ioredis';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env';
import { currentContext } from '../../shared/context/request-context';
import { DB, type Database } from '../../shared/database/database.module';
import { agentCreationAttempt, agentIntention } from '../../shared/database/schema/index';
import { DomainError } from '../../shared/http/api-exception.filter';
import { DistributedLock } from '../../shared/redis/distributed-lock';
import { REDIS } from '../../shared/redis/redis.module';
import {
  GptMakerClient,
  GptMakerError,
  type GptMakerNewAgent,
  type GptMakerWebhooks,
  fromGptMakerName,
  TenantAgentLimitService,
  WEBHOOK_EVENTS,
} from '../gptmaker';
import {
  type AiModel,
  assertAssignable,
  engineOf,
  isAssignable,
  lacksTools,
  ModelCatalogService,
} from '../models';
import { OUTBOX_OPERATIONS, PaymentsOutbox } from '../payments';
import type { TenantStatus } from '../tenancy';
import { AgentAccessPolicy } from './agent-access.policy';
import { AgentEvents } from './agent-events';
import { type Agent, AgentRepository, type Executor } from './agent.repository';

/** Dono da operação: tenant da sessão do iframe. */
export interface AgentOwner {
  tenantId: string;
}

// Cobre a criação no GPTMaker e as duas configurações seguintes, com retentativas.
const CREATE_LOCK_TTL_MS = 120_000;
// Duas chamadas ao GPTMaker (dados e settings) e o eventual desfazer.
const AGENT_LOCK_TTL_MS = 90_000;

/** Dados do agente espelhados em `PUT /agent/{id}` no GPTMaker. */
const PROFILE_FIELDS = [
  'name',
  'avatarUrl',
  'behavior',
  'type',
  'communicationType',
  'jobName',
  'jobSite',
  'jobDescription',
] as const;
type Profile = Pick<Agent, (typeof PROFILE_FIELDS)[number]>;

/**
 * Gestão de agentes do tenant (spec agent-management) sobre o workspace GPTMaker compartilhado.
 * O GPTMaker é alterado primeiro; o registro local só é gravado depois que ele confirma.
 */
@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);
  private readonly lock: DistributedLock;

  constructor(
    private readonly agents: AgentRepository,
    private readonly limits: TenantAgentLimitService,
    private readonly models: ModelCatalogService,
    private readonly gptmaker: GptMakerClient,
    private readonly outbox: PaymentsOutbox,
    private readonly access: AgentAccessPolicy,
    private readonly events: AgentEvents,
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) redis: Redis,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.lock = new DistributedLock(redis);
  }

  async list(tenantId: string): Promise<AgentView[]> {
    const [rows, models] = await Promise.all([this.agents.list(tenantId), this.modelsById()]);
    // Só os agentes com modelo sem ferramentas precisam da contagem: uma consulta agrupada.
    const counts = await this.activeIntentionCounts(
      tenantId,
      rows.filter((row) => lacksTools(models.get(row.modelId)!)).map((row) => row.id),
    );
    return rows.map((row) => toView(row, models.get(row.modelId)!, counts.get(row.id) ?? 0));
  }

  async get(tenantId: string, id: string): Promise<AgentView> {
    const [row, models] = await Promise.all([this.agents.getById(tenantId, id), this.modelsById()]);
    return toView(
      row,
      models.get(row.modelId)!,
      await this.activeIntentionsOf(row, models.get(row.modelId)!),
    );
  }

  /**
   * Modelos que o tenant pode escolher, do mais barato ao mais caro: o padrão do catálogo e os
   * disponíveis ao tenant, sem olhar o plano (mesma regra da criação e da troca de modelo).
   */
  async availableModels(tenantId: string): Promise<AvailableModel[]> {
    const [models, allowed, initial] = await Promise.all([
      this.models.list(),
      this.models.listAvailable(tenantId),
      this.models.resolveInitialFor(tenantId),
    ]);
    const engineById = new Map(models.map((model) => [model.id, engineOf(model)]));
    const byId = new Map<string, AvailableModel>(
      allowed.map((model) => [
        model.id,
        {
          ...model,
          isInitial: model.id === initial?.id,
          engine: engineById.get(model.id) ?? ('gptmaker' as const),
        },
      ]),
    );
    const fallback = models.find((model) => model.isDefault && model.active);
    if (fallback && isAssignable(fallback) && !byId.has(fallback.id)) {
      byId.set(fallback.id, {
        id: fallback.id,
        code: fallback.code,
        displayName: fallback.displayName,
        description: fallback.description,
        creditsPerResponse: fallback.creditsPerResponse,
        isDefault: true,
        isInitial: fallback.id === initial?.id,
        engine: engineOf(fallback),
      });
    }
    return [...byId.values()].sort(
      (a, b) =>
        a.creditsPerResponse - b.creditsPerResponse || a.displayName.localeCompare(b.displayName),
    );
  }

  /**
   * Cria o agente no GPTMaker (com o nome puro), aplica o modelo em `prefferModel`,
   * aponta os webhooks para esta API e só então grava o registro local `ACTIVE`. Criações do mesmo
   * tenant são serializadas para o limite de agentes valer sob concorrência.
   */
  async create(owner: AgentOwner, raw: AgentProvisionInput): Promise<AgentView> {
    const input = agentProvisionSchema.parse(raw);
    const outcome = await this.lock.runExclusive(
      `agent-create:${owner.tenantId}`,
      CREATE_LOCK_TTL_MS,
      async () => {
        await this.limits.assertCanCreate(owner.tenantId);
        const model = await this.resolveModel(owner.tenantId, input.modelId);
        return toView(await this.createRemoteAndLocal(owner, input, model), model);
      },
    );
    if (!outcome.ran) {
      throw new DomainError(
        'AGENT_CREATION_IN_PROGRESS',
        'Outro agente está sendo criado; aguarde e tente de novo',
        HttpStatus.CONFLICT,
      );
    }
    await this.events.emit({
      agentId: outcome.result.id,
      tenantId: owner.tenantId,
      kind: 'created',
    });
    return outcome.result;
  }

  /**
   * Vincula um agente órfão do workspace a um tenant (spec admin-backoffice, "Vincular agente
   * órfão"; backoffice 15.6): o mesmo que a criação faz, sobre um agente que já existe no
   * GPTMaker. Tira o prefixo legado do nome, aplica um modelo permitido pelo plano (o atual, se
   * permitido; senão o padrão), aponta os webhooks para esta API com token novo e grava o registro
   * local (com o espelho na assinatura). O status vem do GPTMaker (`DISABLED` ⇒ inativo `MANUAL`).
   * Conta no limite de agentes do tenant.
   */
  async adopt(owner: AgentOwner, gptmakerAgentId: string): Promise<AgentView> {
    const outcome = await this.lock.runExclusive(
      `agent-create:${owner.tenantId}`,
      CREATE_LOCK_TTL_MS,
      async () => {
        await this.limits.assertCanCreate(owner.tenantId);
        const linked = await this.agents.findByGptMakerId(gptmakerAgentId);
        if (linked?.status === 'DELETED') {
          throw new DomainError(
            'AGENT_REMOVED_LOCALLY',
            'Este agente foi removido no app e ficou no GPTMaker; remova-o do workspace em vez de vincular',
            HttpStatus.CONFLICT,
          );
        }
        if (linked) {
          throw new DomainError(
            'AGENT_ALREADY_LINKED',
            'Este agente do GPTMaker já pertence a um portal',
            HttpStatus.CONFLICT,
          );
        }
        const remote = await this.callGptMaker(() => this.gptmaker.getAgent(gptmakerAgentId));
        const settings = await this.callGptMaker(() =>
          this.gptmaker.getAgentSettings(gptmakerAgentId),
        );
        const catalog = await this.models.list();
        const current = catalog.find((m) => m.code === settings.prefferModel);
        // Agente que já existe no GPTMaker nunca recebe modelo interno: a queda é o padrão do
        // catálogo, não o modelo inicial de agente novo.
        const model = await this.resolveModel(owner.tenantId, current?.id, false).catch(() =>
          this.resolveModel(owner.tenantId, undefined, false),
        );
        const profile: Profile = {
          name: fromGptMakerName(remote.name ?? '').trim() || 'Agente',
          avatarUrl: remote.avatar ?? null,
          behavior: remote.behavior ?? null,
          type: agentTypeSchema.safeParse(remote.type).success
            ? (remote.type as Agent['type'])
            : 'SUPPORT',
          communicationType: communicationTypeSchema.safeParse(remote.communicationType).success
            ? (remote.communicationType as Agent['communicationType'])
            : 'NORMAL',
          jobName: remote.jobName ?? null,
          jobSite: remote.jobSite ?? null,
          jobDescription: remote.jobDescription ?? null,
        };

        await this.callGptMaker(() =>
          this.gptmaker.updateAgent(gptmakerAgentId, remoteProfile(profile)),
        );
        if (settings.prefferModel !== model.code) {
          await this.callGptMaker(() =>
            this.gptmaker.updateAgentSettings(gptmakerAgentId, { prefferModel: model.code }),
          );
        }
        const webhookToken = randomBytes(32).toString('base64url');
        await this.callGptMaker(() =>
          this.gptmaker.updateWebhooks(
            gptmakerAgentId,
            webhookUrlsFor(this.env.API_PUBLIC_URL, webhookToken),
          ),
        );
        const inactive = remote.status === 'DISABLED';
        const row = await this.mirrored(owner.tenantId, (tx) =>
          this.agents.insert(
            owner.tenantId,
            {
              gptmakerAgentId,
              ...profile,
              modelId: model.id,
              status: inactive ? 'INACTIVE' : 'ACTIVE',
              inactiveReason: inactive ? 'MANUAL' : null,
              webhookTokenHash: hashWebhookToken(webhookToken),
            },
            tx,
          ),
        );
        return toView(row, model);
      },
    );
    if (!outcome.ran) {
      throw new DomainError(
        'AGENT_CREATION_IN_PROGRESS',
        'Outro agente está sendo criado neste portal; aguarde e tente de novo',
        HttpStatus.CONFLICT,
      );
    }
    await this.events.emit({
      agentId: outcome.result.id,
      tenantId: owner.tenantId,
      kind: 'created',
    });
    return outcome.result;
  }

  /**
   * Edita nome, avatar, modelo e settings operacionais; o resto vem da publicação da função. O
   * GPTMaker é atualizado antes do registro local; se a segunda chamada falhar, a primeira é
   * desfeita, e o registro local fica como estava.
   */
  async update(owner: AgentOwner, id: string, raw: UpdateAgentInput): Promise<AgentView> {
    const input = updateAgentSchema.parse(raw);
    return this.applyUpdate(owner, id, {
      profile: { name: input.name, avatarUrl: input.avatarUrl },
      modelId: input.modelId,
      settings: input.settings,
      businessHours: input.businessHours,
      outOfHoursMessage: input.outOfHoursMessage,
      outOfHoursTransfer: input.outOfHoursTransfer,
      inactivityRules: input.inactivityRules,
    });
  }

  /**
   * Aplica o resultado compilado da função (design D5): comportamento, tipo, tom, dados da empresa
   * e settings derivados. Só a publicação da função chama.
   */
  async applyFunctionProfile(
    owner: AgentOwner,
    id: string,
    patch: {
      profile: Omit<Profile, 'name' | 'avatarUrl'>;
      settings: AgentSettings;
    },
  ): Promise<AgentView> {
    return this.applyUpdate(owner, id, { profile: patch.profile, settings: patch.settings });
  }

  private async applyUpdate(
    owner: AgentOwner,
    id: string,
    input: {
      profile: Partial<Profile>;
      modelId?: string;
      settings?: AgentSettings;
      /** `undefined` mantém; `null` remove (24h). Só local: o GPTMaker não conhece o horário. */
      businessHours?: Agent['businessHours'];
      outOfHoursMessage?: string | null;
      outOfHoursTransfer?: boolean;
      /** `undefined` mantém; `null` remove. Só local e só no motor interno (spec agent-inactivity). */
      inactivityRules?: Agent['inactivityRules'];
    },
  ): Promise<AgentView> {
    return this.withAgentLock(owner.tenantId, id, async () => {
      const current = await this.agents.getById(owner.tenantId, id);
      if (current.status === 'OUT_OF_SYNC') throw outOfSync();

      const modelChanged = input.modelId !== undefined && input.modelId !== current.modelId;
      const currentModel = (await this.modelsById()).get(current.modelId)!;
      // Troca de modelo passa pela regra de disponibilidade; manter o atual não (pode ter mudado).
      const model = modelChanged
        ? await this.resolveModel(owner.tenantId, input.modelId)
        : currentModel;
      // Modelo que não chama ferramentas deixaria as intenções ativas sem execução (spec
      // agent-engine-tools): recusa antes de qualquer chamada ao GPTMaker.
      if (modelChanged && lacksTools(model)) {
        const active = await this.activeIntentionsOf(current, model);
        if (active > 0) throw modelLacksTools(active);
      }
      const engineChanged = engineOf(model) !== engineOf(currentModel);
      // Os degraus de inatividade só existem no motor interno: o do GPTMaker tem a própria lógica.
      if (input.inactivityRules && engineOf(model) === 'gptmaker') {
        throw inactivityNeedsInternalEngine();
      }

      const next = input.profile;
      const profile: Profile = {
        name: next.name ?? current.name,
        avatarUrl: keep(next.avatarUrl, current.avatarUrl),
        behavior: keep(next.behavior, current.behavior),
        type: next.type ?? current.type,
        communicationType: next.communicationType ?? current.communicationType,
        jobName: keep(next.jobName, current.jobName),
        jobSite: keep(next.jobSite, current.jobSite),
        jobDescription: keep(next.jobDescription, current.jobDescription),
      };
      const settings = { ...current.settings, ...input.settings };
      const profileChanged = PROFILE_FIELDS.some((field) => profile[field] !== current[field]);
      const settingsChanged =
        modelChanged ||
        Object.entries(input.settings ?? {}).some(
          ([key, value]) => current.settings[key] !== value,
        );

      // O motor interno não usa o GPTMaker. Só há o que espelhar lá quando o novo motor é o do
      // GPTMaker; ao voltar, o espelho (parado desde a troca) recebe perfil e settings de novo, e
      // se ele nunca existiu é criado agora. Falha em qualquer passo desfaz o que foi feito.
      const mirror = current.gptmakerAgentId;
      const toGptmaker = engineOf(model) === 'gptmaker';
      const resync = toGptmaker && engineChanged;
      let created: Awaited<ReturnType<AgentService['createMirror']>> | null = null;

      if (toGptmaker && !mirror) {
        created = await this.createMirror(owner, profile, settings, model);
      } else if (toGptmaker && mirror) {
        if (profileChanged || resync) {
          await this.callGptMaker(() => this.gptmaker.updateAgent(mirror, remoteProfile(profile)));
        }
        if (settingsChanged || resync) {
          try {
            // Semântica do PUT (merge ou substituição) não documentada: envia as settings locais junto.
            await this.callGptMaker(() =>
              this.gptmaker.updateAgentSettings(mirror, {
                ...settings,
                prefferModel: model.code,
              }),
            );
          } catch (error) {
            if (profileChanged || resync) await this.revertProfile(owner, current);
            throw error;
          }
        }
      }

      const patch = {
        ...profile,
        modelId: model.id,
        settings,
        ...(input.businessHours !== undefined && { businessHours: input.businessHours }),
        ...(input.outOfHoursMessage !== undefined && {
          outOfHoursMessage: input.outOfHoursMessage,
        }),
        ...(input.outOfHoursTransfer !== undefined && {
          outOfHoursTransfer: input.outOfHoursTransfer,
        }),
        ...(input.inactivityRules !== undefined && { inactivityRules: input.inactivityRules }),
        ...(created && {
          gptmakerAgentId: created.remoteId,
          webhookTokenHash: hashWebhookToken(created.webhookToken),
        }),
      };
      // O item de assinatura só leva o título: outras edições não mudam o espelho.
      let updated: Agent;
      try {
        updated =
          profile.name !== current.name || created
            ? await this.mirrored(owner.tenantId, async (tx) => {
                if (created) await created.settle(tx);
                return this.agents.update(owner.tenantId, id, patch, tx);
              })
            : (await this.agents.update(owner.tenantId, id, patch))!;
      } catch (error) {
        if (created && (await this.discardRemote(created.remoteId))) await created.settle();
        throw error;
      }
      const view = toView(updated, model, await this.activeIntentionsOf(updated, model));
      // O novo motor pode precisar preparar dados do agente (ex.: indexar os textos para o motor interno).
      if (engineChanged) {
        await this.events.emit({ agentId: id, tenantId: owner.tenantId, kind: 'engine-changed' });
      }
      if (profile.name !== current.name || profile.avatarUrl !== current.avatarUrl) {
        await this.events.emit({ agentId: id, tenantId: owner.tenantId, kind: 'profile-updated' });
      }
      return view;
    });
  }

  /**
   * Inativa no GPTMaker e localmente (motivo `MANUAL`): o chatbot deixa de encaminhar mensagens
   * e o agente não consome créditos. Agente já inativo, por qualquer motivo, fica como está.
   */
  async inactivate(owner: AgentOwner, id: string): Promise<AgentView> {
    return this.withAgentLock(owner.tenantId, id, async () => {
      const current = await this.agents.getById(owner.tenantId, id);
      if (current.status === 'OUT_OF_SYNC') throw outOfSync();
      if (current.status === 'INACTIVE') return this.view(current);

      // Agente de motor interno não tem espelho no GPTMaker: só o registro local muda.
      const mirror = current.gptmakerAgentId;
      if (mirror) await this.callGptMaker(() => this.gptmaker.inactivateAgent(mirror));
      const updated = await this.mirrored(owner.tenantId, (tx) =>
        this.agents.update(
          owner.tenantId,
          id,
          { status: 'INACTIVE', inactiveReason: 'MANUAL' },
          tx,
        ),
      );
      return this.view(updated);
    });
  }

  /**
   * Reativa um agente inativado pelo próprio tenant. Inativações do sistema (assinatura expirada,
   * suspensão, desinstalação) só são desfeitas pelo evento que as causou; com tenant suspenso ou
   * assinatura encerrada, nem o manual volta. O limite de agentes conta os inativos, então
   * reativar nunca o ultrapassa.
   */
  async activate(
    owner: AgentOwner & { tenantStatus: TenantStatus },
    id: string,
  ): Promise<AgentView> {
    return this.withAgentLock(owner.tenantId, id, async () => {
      const current = await this.agents.getById(owner.tenantId, id);
      if (current.status === 'OUT_OF_SYNC') throw outOfSync();
      if (current.status === 'ACTIVE') return this.view(current);
      if (current.inactiveReason !== 'MANUAL') {
        throw new DomainError(
          'AGENT_INACTIVE_BY_SYSTEM',
          'O agente foi inativado pelo sistema e volta sozinho quando a causa for resolvida',
          HttpStatus.CONFLICT,
          { reason: current.inactiveReason },
        );
      }
      const block = await this.access.blockingReason(owner.tenantId, owner.tenantStatus);
      if (block === 'TENANT_SUSPENDED') {
        throw new DomainError(
          'TENANT_SUSPENDED',
          'A conta está suspensa; fale com o suporte para reativar agentes',
          HttpStatus.CONFLICT,
        );
      }
      if (block) {
        throw new DomainError(
          'SUBSCRIPTION_INACTIVE',
          'A assinatura não está ativa; regularize o pagamento para reativar agentes',
          HttpStatus.CONFLICT,
        );
      }

      const mirror = current.gptmakerAgentId;
      if (mirror) await this.callGptMaker(() => this.gptmaker.activateAgent(mirror));
      const updated = await this.mirrored(owner.tenantId, (tx) =>
        this.agents.update(owner.tenantId, id, { status: 'ACTIVE', inactiveReason: null }, tx),
      );
      return this.view(updated);
    });
  }

  /**
   * Remove no GPTMaker e marca o registro local `DELETED` (soft delete, preserva o histórico de
   * consumo e libera a vaga no limite de agentes). Agente que já não existe no GPTMaker, inclusive
   * `OUT_OF_SYNC` ou removido lá numa tentativa anterior que falhou no banco, é só marcado aqui.
   */
  async remove(owner: AgentOwner, id: string): Promise<void> {
    await this.withAgentLock(owner.tenantId, id, async () => {
      const current = await this.agents.getById(owner.tenantId, id);
      const mirror = current.gptmakerAgentId;
      if (mirror) {
        await this.callGptMaker(async () => {
          try {
            await this.gptmaker.deleteAgent(mirror);
          } catch (error) {
            if (!(error instanceof GptMakerError && error.kind === 'NOT_FOUND')) throw error;
          }
        });
      }
      await this.mirrored(owner.tenantId, (tx) => this.agents.markDeleted(owner.tenantId, id, tx));
    });
    await this.events.emit({ agentId: id, tenantId: owner.tenantId, kind: 'removed' });
  }

  /**
   * Grava a mudança local e agenda, na mesma transação, o espelho do agente como item de
   * assinatura (spec payments-integration): falha na plataforma não bloqueia o agente.
   */
  private mirrored(
    tenantId: string,
    write: (tx: Executor) => Promise<Agent | undefined>,
  ): Promise<Agent> {
    return this.db.transaction(async (tx) => {
      const row = (await write(tx))!;
      await this.outbox.enqueue(tenantId, OUTBOX_OPERATIONS.agentItemSync, row.id, tx);
      return row;
    });
  }

  private async view(row: Agent): Promise<AgentView> {
    const model = (await this.modelsById()).get(row.modelId)!;
    return toView(row, model, await this.activeIntentionsOf(row, model));
  }

  /**
   * Intenções ativas por agente, lidas direto do schema (o módulo `intentions` importa este, não o
   * contrário). Filtra por tenant: a contagem nunca atravessa portais.
   */
  private async activeIntentionCounts(
    tenantId: string,
    agentIds: string[],
  ): Promise<Map<string, number>> {
    if (agentIds.length === 0) return new Map();
    const rows = await this.db
      .select({ agentId: agentIntention.agentId, total: sql<number>`count(*)::int` })
      .from(agentIntention)
      .where(
        and(
          eq(agentIntention.tenantId, tenantId),
          inArray(agentIntention.agentId, agentIds),
          eq(agentIntention.active, true),
          isNull(agentIntention.deletedAt),
        ),
      )
      .groupBy(agentIntention.agentId);
    return new Map(rows.map((row) => [row.agentId, row.total]));
  }

  /** Só consulta quando o modelo se sabe sem ferramentas; senão não há aviso possível. */
  private async activeIntentionsOf(row: Agent, model: AiModel): Promise<number> {
    if (!lacksTools(model)) return 0;
    return (await this.activeIntentionCounts(row.tenantId, [row.id])).get(row.id) ?? 0;
  }

  /** Serializa alterações do mesmo agente; a segunda recebe 409 em vez de esperar. */
  private async withAgentLock<T>(tenantId: string, id: string, fn: () => Promise<T>): Promise<T> {
    const outcome = await this.lock.runExclusive(`agent:${tenantId}:${id}`, AGENT_LOCK_TTL_MS, fn);
    if (!outcome.ran) {
      throw new DomainError(
        'AGENT_BUSY',
        'O agente está sendo alterado; aguarde e tente de novo',
        HttpStatus.CONFLICT,
      );
    }
    return outcome.result;
  }

  private async revertProfile(owner: AgentOwner, previous: Agent): Promise<void> {
    if (!previous.gptmakerAgentId) return;
    try {
      await this.gptmaker.updateAgent(previous.gptmakerAgentId, remoteProfile(previous));
    } catch (error) {
      this.logger.error(
        { agentId: previous.id, err: error },
        'dados do agente ficaram divergentes no GPTMaker após falha na edição',
      );
    }
  }

  private async createRemoteAndLocal(
    owner: AgentOwner,
    input: ReturnType<typeof agentProvisionSchema.parse>,
    model: AiModel,
  ): Promise<Agent> {
    const profile: Profile = {
      name: input.name,
      avatarUrl: input.avatarUrl ?? null,
      behavior: input.behavior ?? null,
      type: input.type,
      communicationType: input.communicationType,
      jobName: input.jobName ?? null,
      jobSite: input.jobSite ?? null,
      jobDescription: input.jobDescription ?? null,
    };

    // Agente de motor interno nasce só local, sem agente no GPTMaker (spec internal-engine). O
    // token dos webhooks do GPTMaker não é usado, mas a coluna exige o hash.
    if (engineOf(model) === 'internal') {
      const webhookToken = randomBytes(32).toString('base64url');
      return this.mirrored(owner.tenantId, (tx) =>
        this.agents.insert(
          owner.tenantId,
          {
            gptmakerAgentId: null,
            ...profile,
            modelId: model.id,
            settings: input.settings ?? {},
            status: 'ACTIVE',
            webhookTokenHash: hashWebhookToken(webhookToken),
          },
          tx,
        ),
      );
    }

    const remote = await this.createMirror(owner, profile, input.settings, model);
    try {
      return await this.mirrored(owner.tenantId, async (tx) => {
        await remote.settle(tx);
        return this.agents.insert(
          owner.tenantId,
          {
            gptmakerAgentId: remote.remoteId,
            ...profile,
            modelId: model.id,
            settings: input.settings ?? {},
            status: 'ACTIVE',
            webhookTokenHash: hashWebhookToken(remote.webhookToken),
          },
          tx,
        );
      });
    } catch (error) {
      if (await this.discardRemote(remote.remoteId)) await remote.settle();
      throw error;
    }
  }

  /**
   * Cria o agente no GPTMaker (com o nome puro), aplica o modelo em `prefferModel` e aponta os
   * webhooks para esta API. O registro da tentativa guarda o dono caso a criação deixe um órfão;
   * `settle` o apaga (na transação que grava o agente). O token em claro só vai ao GPTMaker, na URL
   * dos webhooks; quem chama grava o hash.
   */
  private async createMirror(
    owner: AgentOwner,
    profile: Profile,
    settings: AgentSettings | undefined,
    model: AiModel,
  ): Promise<{
    remoteId: string;
    webhookToken: string;
    settle: (db?: Executor) => Promise<unknown>;
  }> {
    // Sem o prefixo no nome, é este registro que aponta o dono se a criação deixar um órfão.
    const [attempt] = await this.db
      .insert(agentCreationAttempt)
      .values({ tenantId: owner.tenantId, name: profile.name })
      .returning({ id: agentCreationAttempt.id });
    const attemptId = attempt!.id;
    const settle = (db: Executor = this.db) =>
      db.delete(agentCreationAttempt).where(eq(agentCreationAttempt.id, attemptId));

    const remote = await this.callGptMaker(async () => {
      try {
        return await this.gptmaker.createAgent(remoteProfile(profile));
      } catch (error) {
        // Recusa é certeza de que nada foi criado; demais falhas podem ter criado (fica o registro).
        if (error instanceof GptMakerError && error.kind === 'VALIDATION') await settle();
        throw error;
      }
    });
    await this.db
      .update(agentCreationAttempt)
      .set({ gptmakerAgentId: remote.id })
      .where(eq(agentCreationAttempt.id, attemptId));

    const webhookToken = randomBytes(32).toString('base64url');
    try {
      await this.callGptMaker(() =>
        this.gptmaker.updateAgentSettings(remote.id, {
          ...settings,
          prefferModel: model.code,
        }),
      );
      await this.callGptMaker(() =>
        this.gptmaker.updateWebhooks(
          remote.id,
          webhookUrlsFor(this.env.API_PUBLIC_URL, webhookToken),
        ),
      );
    } catch (error) {
      if (await this.discardRemote(remote.id)) await settle();
      throw error;
    }
    return { remoteId: remote.id, webhookToken, settle };
  }

  /**
   * Sem `modelId`, o modelo inicial de agente novo, se o tenant pode usá-lo, e senão o padrão do
   * catálogo, sempre ativo (spec ai-model-catalog, "Modelo inicial de agente novo"); `useInitial`
   * falso pula o inicial. Com `modelId`, o modelo precisa estar ativo e ser o padrão ou estar
   * disponível ao tenant (atribuível e, se interno, liberado ao portal); o plano não influencia.
   */
  private async resolveModel(
    tenantId: string,
    modelId: string | undefined,
    useInitial = true,
  ): Promise<AiModel> {
    const models = await this.models.list();
    const model = modelId
      ? models.find((row) => row.id === modelId)
      : ((useInitial ? await this.models.resolveInitialFor(tenantId) : undefined) ??
        models.find((row) => row.isDefault));
    if (!modelId && !model) {
      throw new DomainError(
        'NO_DEFAULT_MODEL',
        'Nenhum modelo padrão configurado',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (!model?.active) throw modelNotAllowed();
    // Modelo interno não vai a agente (nem como `prefferModel` no GPTMaker) até o motor existir.
    assertAssignable(model);
    if (model.isDefault) return model;

    if (!(await this.models.isAvailableToTenant(tenantId, model.id))) throw modelNotAllowed();
    return model;
  }

  /**
   * Desfaz a criação remota. Se falhar, o registro da criação fica e o `workspace-sync` sugere o
   * dono do órfão por ele.
   */
  private async discardRemote(gptmakerAgentId: string): Promise<boolean> {
    try {
      await this.gptmaker.deleteAgent(gptmakerAgentId);
      return true;
    } catch (error) {
      this.logger.error(
        { gptmakerAgentId, err: error },
        'agente criado no GPTMaker ficou órfão após falha na criação',
      );
      return false;
    }
  }

  /** Falha do GPTMaker vira erro recuperável com o `traceId` para o suporte localizar o log. */
  private async callGptMaker<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof GptMakerError)) throw error;
      const traceId = currentContext()?.traceId;
      this.logger.error(
        { traceId, operation: error.operation, kind: error.kind, err: error },
        'falha no GPTMaker',
      );
      if (error.kind === 'VALIDATION') {
        throw new DomainError(
          'GPTMAKER_REJECTED',
          'O GPTMaker recusou os dados do agente; nada foi alterado. Revise os campos',
          HttpStatus.UNPROCESSABLE_ENTITY,
          { traceId, reason: error.message },
        );
      }
      throw new DomainError(
        'GPTMAKER_UNAVAILABLE',
        'Não foi possível concluir no GPTMaker agora; nada foi alterado. Tente de novo em instantes',
        HttpStatus.SERVICE_UNAVAILABLE,
        { traceId },
      );
    }
  }

  /** Inclui removidos: a chave estrangeira garante que o modelo do agente existe. */
  private async modelsById(): Promise<Map<string, AiModel>> {
    const models = await this.models.list({ includeDeleted: true });
    return new Map(models.map((model) => [model.id, model]));
  }
}

export function hashWebhookToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** URLs dos 8 webhooks do agente nesta API, com o token do agente em `?t=`. */
export function webhookUrlsFor(base: string, token: string): GptMakerWebhooks {
  return Object.fromEntries(
    WEBHOOK_EVENTS.map((event) => [
      event,
      `${base}/gptmaker/webhooks/${event}?t=${encodeURIComponent(token)}`,
    ]),
  );
}

/** `undefined` mantém o valor atual; `null` limpa. */
function keep<T>(value: T | null | undefined, current: T | null): T | null {
  return value === undefined ? current : value;
}

/**
 * Corpo de `POST|PUT /agent` no GPTMaker, com o nome puro (sem o prefixo legado do tenant). Texto
 * limpo vai como string vazia, pois omitir o campo não o apaga num PUT de semântica não documentada.
 */
export function remoteProfile(profile: Profile): GptMakerNewAgent {
  return {
    name: profile.name.trim(),
    avatar: profile.avatarUrl ?? undefined,
    behavior: profile.behavior ?? '',
    type: profile.type,
    communicationType: profile.communicationType,
    jobName: profile.jobName ?? '',
    jobSite: profile.jobSite ?? undefined,
    jobDescription: profile.jobDescription ?? '',
  };
}

const outOfSync = () =>
  new DomainError(
    'AGENT_OUT_OF_SYNC',
    'O agente não foi encontrado no GPTMaker; fale com o suporte',
    HttpStatus.CONFLICT,
  );

const modelLacksTools = (activeIntentions: number) =>
  new DomainError(
    MODEL_LACKS_TOOLS,
    `Este modelo não executa intenções e o agente tem ${activeIntentions} intenção(ões) ativa(s); troque por um modelo com ferramentas ou desative as intenções`,
    HttpStatus.UNPROCESSABLE_ENTITY,
    { activeIntentions },
  );

const inactivityNeedsInternalEngine = () =>
  new DomainError(
    'INACTIVITY_NEEDS_INTERNAL_ENGINE',
    'A inatividade só vale para agentes de motor interno',
    HttpStatus.UNPROCESSABLE_ENTITY,
  );

const modelNotAllowed = () =>
  new DomainError(
    'MODEL_NOT_ALLOWED',
    'Modelo inativo ou não permitido pelo plano',
    HttpStatus.UNPROCESSABLE_ENTITY,
  );

function toView(row: Agent, model: AiModel, activeIntentions = 0): AgentView {
  return {
    id: row.id,
    name: row.name,
    avatarUrl: row.avatarUrl,
    behavior: row.behavior,
    type: row.type,
    communicationType: row.communicationType,
    jobName: row.jobName,
    jobSite: row.jobSite,
    jobDescription: row.jobDescription,
    model: {
      id: model.id,
      code: model.code,
      displayName: model.displayName,
      creditsPerResponse: model.creditsPerResponse,
    },
    engine: engineOf(model),
    unsupported: unsupportedFeaturesOf(engineOf(model)),
    toolsWarning: lacksTools(model) && activeIntentions > 0 ? { activeIntentions } : null,
    settings: row.settings,
    businessHours: row.businessHours,
    outOfHoursMessage: row.outOfHoursMessage,
    outOfHoursTransfer: row.outOfHoursTransfer,
    inactivityRules: row.inactivityRules,
    status: row.status as AgentView['status'],
    inactiveReason: row.inactiveReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
