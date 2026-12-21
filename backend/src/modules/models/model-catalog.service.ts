import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  createModelSchema,
  MODEL_LACKS_TOOLS,
  removeModelSchema,
  updateModelSchema,
  type CreateModelInput,
  type RemoveModelInput,
  type UpdateModelInput,
} from '@gptmaker/contracts';
import { and, asc, count, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import {
  agent,
  aiModel,
  aiModelCostHistory,
  agentIntention,
  aiModelTenantAccess,
} from '../../shared/database/schema/index';
import { DomainError } from '../../shared/http/api-exception.filter';
import { GPTMAKER_KNOWN_MODELS, GptMakerClient } from '../gptmaker';
import { assignableProviders, isAssignable } from './internal-model-guard';
import { lacksTools } from './model-capabilities';
import { isUniqueViolation } from './pg-errors';

export type AiModel = typeof aiModel.$inferSelect;

/** Modelo oferecido ao tenant na escolha do modelo do agente. */
export interface AllowedModel {
  id: string;
  code: string;
  displayName: string;
  description: string | null;
  creditsPerResponse: number;
  isDefault: boolean;
}

export interface AffectedAgent {
  id: string;
  tenantId: string;
  name: string;
  status: string;
}

/**
 * Catálogo de modelos (spec ai-model-catalog). `actor` identifica o autor da alteração
 * (ex.: `operator:<id>`); a autorização fica na borda HTTP do backoffice (tarefa 15.1).
 */
@Injectable()
export class ModelCatalogService {
  private readonly logger = new Logger(ModelCatalogService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly gptmaker: GptMakerClient,
  ) {}

  list(options: { includeDeleted?: boolean } = {}): Promise<AiModel[]> {
    return this.db
      .select()
      .from(aiModel)
      .where(options.includeDeleted ? undefined : isNull(aiModel.deletedAt))
      .orderBy(asc(aiModel.displayName));
  }

  async get(id: string): Promise<AiModel> {
    const [row] = await this.db
      .select()
      .from(aiModel)
      .where(and(eq(aiModel.id, id), isNull(aiModel.deletedAt)));
    if (!row)
      throw new DomainError('MODEL_NOT_FOUND', 'Modelo não encontrado', HttpStatus.NOT_FOUND);
    return row;
  }

  async create(raw: CreateModelInput): Promise<AiModel> {
    const input = createModelSchema.parse(raw);
    if (!GPTMAKER_KNOWN_MODELS.includes(input.code) && !input.confirmUnknownCode) {
      throw new DomainError(
        'MODEL_CODE_UNKNOWN',
        `O código ${input.code} não está na lista conhecida do GPTMaker; confirme para cadastrar`,
        HttpStatus.UNPROCESSABLE_ENTITY,
        { code: input.code },
      );
    }
    if (input.isDefault && !input.active) throw inactiveDefault();
    const [existing] = await this.db
      .select({ id: aiModel.id })
      .from(aiModel)
      .where(and(eq(aiModel.code, input.code), isNull(aiModel.deletedAt)));
    if (existing) throw duplicateCode(input.code);

    try {
      return await this.db.transaction(async (tx) => {
        if (input.isDefault)
          await tx.update(aiModel).set({ isDefault: false }).where(eq(aiModel.isDefault, true));
        const [row] = await tx
          .insert(aiModel)
          .values({
            code: input.code,
            displayName: input.displayName,
            description: input.description ?? null,
            creditsPerResponse: input.creditsPerResponse,
            active: input.active,
            isDefault: input.isDefault,
          })
          .returning();
        return row!;
      });
    } catch (error) {
      if (isUniqueViolation(error, 'ai_model_code_uq')) throw duplicateCode(input.code);
      throw error;
    }
  }

  /** Custo novo vale para respostas processadas depois; a alteração fica no histórico. */
  async update(id: string, raw: UpdateModelInput, actor: string): Promise<AiModel> {
    const input = updateModelSchema.parse(raw);
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(aiModel)
        .where(and(eq(aiModel.id, id), isNull(aiModel.deletedAt)))
        .for('update');
      if (!current) throw notFound();
      const costChanged =
        input.creditsPerResponse !== undefined &&
        input.creditsPerResponse !== current.creditsPerResponse;
      if (Object.keys(input).length === 0) return current;
      const [row] = await tx.update(aiModel).set(input).where(eq(aiModel.id, id)).returning();
      if (costChanged) {
        await tx.insert(aiModelCostHistory).values({
          modelId: id,
          previousCost: current.creditsPerResponse,
          newCost: input.creditsPerResponse!,
          changedBy: actor,
        });
        this.logger.log(
          {
            modelId: id,
            code: current.code,
            from: current.creditsPerResponse,
            to: input.creditsPerResponse,
            actor,
          },
          'custo do modelo alterado',
        );
      }
      return row!;
    });
  }

  costHistory(modelId: string) {
    return this.db
      .select()
      .from(aiModelCostHistory)
      .where(eq(aiModelCostHistory.modelId, modelId))
      .orderBy(desc(aiModelCostHistory.changedAt));
  }

  /** Marca como padrão; qualquer outro deixa de ser. */
  async setDefault(id: string): Promise<AiModel> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(aiModel)
        .where(and(eq(aiModel.id, id), isNull(aiModel.deletedAt)))
        .for('update');
      if (!current) throw notFound();
      // Modelo interno nunca é o padrão: o padrão é o fallback de todo agente (spec openrouter-models).
      if (current.provider !== 'gptmaker') throw internalNotDefault();
      if (!current.active) throw inactiveDefault();
      await tx
        .update(aiModel)
        .set({ isDefault: false })
        .where(and(eq(aiModel.isDefault, true), ne(aiModel.id, id)));
      const [row] = await tx
        .update(aiModel)
        .set({ isDefault: true })
        .where(eq(aiModel.id, id))
        .returning();
      return row!;
    });
  }

  /**
   * Marca o modelo com que agente novo nasce (spec ai-model-catalog, "Modelo inicial de agente
   * novo"); com `null`, só tira a marca. Independe do padrão: o padrão segue sendo o fallback e só
   * pode ser do GPTMaker; este pode ser interno. Não mexe em agentes existentes.
   */
  async setInitialForNewAgents(id: string | null): Promise<AiModel | null> {
    return this.db.transaction(async (tx) => {
      if (id === null) {
        await tx
          .update(aiModel)
          .set({ isDefaultForNewAgents: false })
          .where(eq(aiModel.isDefaultForNewAgents, true));
        return null;
      }
      const [current] = await tx
        .select()
        .from(aiModel)
        .where(and(eq(aiModel.id, id), isNull(aiModel.deletedAt)))
        .for('update');
      if (!current) throw notFound();
      if (!current.active) throw inactiveInitial();
      // Agente criado das funções publicadas tem intenções; sem ferramentas elas não rodariam.
      if (lacksTools(current)) throw initialLacksTools();
      await tx
        .update(aiModel)
        .set({ isDefaultForNewAgents: false })
        .where(and(eq(aiModel.isDefaultForNewAgents, true), ne(aiModel.id, id)));
      const [row] = await tx
        .update(aiModel)
        .set({ isDefaultForNewAgents: true })
        .where(eq(aiModel.id, id))
        .returning();
      return row!;
    });
  }

  /**
   * Modelo inicial se o tenant pode usá-lo agora (ativo, atribuível e liberado ao portal); senão
   * `undefined` e quem chama cai no padrão do catálogo, sem erro.
   */
  async resolveInitialFor(tenantId: string): Promise<AiModel | undefined> {
    const [row] = await this.db
      .select()
      .from(aiModel)
      .where(and(eq(aiModel.isDefaultForNewAgents, true), isNull(aiModel.deletedAt)));
    if (!row) return undefined;
    return (await this.isAvailableToTenant(tenantId, row.id)) ? row : undefined;
  }

  async activate(id: string): Promise<AiModel> {
    await this.get(id);
    const [row] = await this.db
      .update(aiModel)
      .set({ active: true })
      .where(eq(aiModel.id, id))
      .returning();
    return row!;
  }

  /** Inativo não pode ser escolhido em novos agentes; os agentes atuais seguem com ele. */
  async deactivate(id: string): Promise<AiModel> {
    const current = await this.get(id);
    if (current.isDefault) throw isDefault();
    if (current.isDefaultForNewAgents) throw isInitial();
    const [row] = await this.db
      .update(aiModel)
      .set({ active: false })
      .where(eq(aiModel.id, id))
      .returning();
    return row!;
  }

  /**
   * Soft delete. Com agentes não removidos usando o modelo, exige substituto ativo e migra cada
   * agente (settings no GPTMaker, depois o registro local). Falha em algum agente interrompe a
   * remoção sem desfazer os já migrados; repetir a chamada continua de onde parou. O modelo é
   * inativado antes da migração para não ser escolhido por agentes novos no meio do caminho.
   */
  async remove(id: string, raw: RemoveModelInput = {}): Promise<{ migratedAgents: number }> {
    const { replacementModelId } = removeModelSchema.parse(raw);
    const current = await this.get(id);
    if (current.isDefault) throw isDefault();
    if (current.isDefaultForNewAgents) throw isInitial();

    const affected = await this.agentsUsing(id);
    if (affected.length > 0 && !replacementModelId) {
      throw new DomainError(
        'MODEL_IN_USE',
        'Modelo em uso por agentes; informe um modelo substituto',
        HttpStatus.CONFLICT,
        { agents: affected },
      );
    }

    let migratedAgents = 0;
    if (affected.length > 0) {
      const replacement = await this.get(replacementModelId!).catch(() => {
        throw new DomainError(
          'REPLACEMENT_MODEL_INVALID',
          'Modelo substituto não encontrado',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      });
      if (replacement.id === id || !replacement.active || !isAssignable(replacement)) {
        throw new DomainError(
          'REPLACEMENT_MODEL_INVALID',
          'O substituto deve ser outro modelo ativo',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      // Substituto sem ferramentas: agente com intenção ativa deixaria de executá-las (spec
      // agent-engine-tools). Recusa antes de inativar o modelo e de migrar qualquer agente.
      if (lacksTools(replacement)) await this.assertNoActiveIntentions(affected);
      if (current.active)
        await this.db.update(aiModel).set({ active: false }).where(eq(aiModel.id, id));
      migratedAgents = await this.migrateAgents(id, replacement);
    }

    await this.db.transaction(async (tx) => {
      const [locked] = await tx
        .select({ id: aiModel.id })
        .from(aiModel)
        .where(eq(aiModel.id, id))
        .for('update');
      if (!locked) throw notFound();
      const remaining = await this.agentsUsing(id, tx);
      if (remaining.length > 0) {
        throw new DomainError(
          'MODEL_IN_USE',
          'Modelo passou a ser usado por outros agentes durante a remoção; tente novamente',
          HttpStatus.CONFLICT,
          { agents: remaining },
        );
      }
      await tx
        .update(aiModel)
        .set({ active: false, deletedAt: new Date() })
        .where(eq(aiModel.id, id));
    });
    this.logger.log(
      { modelId: id, code: current.code, replacementModelId, migratedAgents },
      'modelo removido',
    );
    return { migratedAgents };
  }

  /**
   * Modelos que o tenant pode escolher (spec ai-model-catalog, "Disponibilidade de modelos
   * independente do plano"): ativos, não removidos e atribuíveis. Modelo interno fica de fora
   * enquanto o motor próprio estiver desligado (guarda) e, quando houver restrição por portal, só
   * entra para os tenants da lista. O plano do tenant não influencia.
   */
  listAvailable(tenantId: string): Promise<AllowedModel[]> {
    return this.db
      .select({
        id: aiModel.id,
        code: aiModel.code,
        displayName: aiModel.displayName,
        description: aiModel.description,
        creditsPerResponse: aiModel.creditsPerResponse,
        isDefault: aiModel.isDefault,
      })
      .from(aiModel)
      .where(
        and(
          eq(aiModel.active, true),
          isNull(aiModel.deletedAt),
          inArray(aiModel.provider, assignableProviders()),
          tenantAccessFilter(tenantId),
        ),
      )
      .orderBy(asc(aiModel.creditsPerResponse), asc(aiModel.displayName));
  }

  /** Mesma regra de `listAvailable`, para um modelo só (rotas do portal que recebem `modelId`). */
  async isAvailableToTenant(tenantId: string, modelId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ total: count() })
      .from(aiModel)
      .where(
        and(
          eq(aiModel.id, modelId),
          eq(aiModel.active, true),
          isNull(aiModel.deletedAt),
          inArray(aiModel.provider, assignableProviders()),
          tenantAccessFilter(tenantId),
        ),
      );
    return (row?.total ?? 0) > 0;
  }

  private agentsUsing(
    modelId: string,
    executor: Pick<Database, 'select'> = this.db,
  ): Promise<AffectedAgent[]> {
    return executor
      .select({ id: agent.id, tenantId: agent.tenantId, name: agent.name, status: agent.status })
      .from(agent)
      .where(and(eq(agent.modelId, modelId), ne(agent.status, 'DELETED')));
  }

  private async assertNoActiveIntentions(agents: AffectedAgent[]): Promise<void> {
    const rows = await this.db
      .select({ agentId: agentIntention.agentId, total: count() })
      .from(agentIntention)
      .where(
        and(
          inArray(
            agentIntention.agentId,
            agents.map((a) => a.id),
          ),
          eq(agentIntention.active, true),
          isNull(agentIntention.deletedAt),
        ),
      )
      .groupBy(agentIntention.agentId);
    if (rows.length === 0) return;
    const blocked = new Set(rows.map((row) => row.agentId));
    throw new DomainError(
      MODEL_LACKS_TOOLS,
      'O modelo substituto não executa intenções e há agentes com intenções ativas; escolha outro substituto',
      HttpStatus.UNPROCESSABLE_ENTITY,
      { agents: agents.filter((a) => blocked.has(a.id)) },
    );
  }

  private async migrateAgents(fromModelId: string, replacement: AiModel): Promise<number> {
    const rows = await this.db
      .select({
        id: agent.id,
        gptmakerAgentId: agent.gptmakerAgentId,
        status: agent.status,
        settings: agent.settings,
      })
      .from(agent)
      .where(and(eq(agent.modelId, fromModelId), ne(agent.status, 'DELETED')));

    let migrated = 0;
    const failed: Array<{ agentId: string; reason: string }> = [];
    for (const row of rows) {
      try {
        // Agente fora de sincronia não existe no GPTMaker: só o registro local muda.
        if (row.status !== 'OUT_OF_SYNC' && row.gptmakerAgentId) {
          // Semântica do PUT (merge ou substituição) não documentada: envia as settings locais junto.
          await this.gptmaker.updateAgentSettings(row.gptmakerAgentId, {
            ...row.settings,
            prefferModel: replacement.code,
          });
        }
        await this.db
          .update(agent)
          .set({ modelId: replacement.id })
          .where(and(eq(agent.id, row.id), eq(agent.modelId, fromModelId)));
        migrated++;
      } catch (error) {
        this.logger.warn(
          { agentId: row.id, err: error },
          'falha ao migrar agente para o modelo substituto',
        );
        failed.push({
          agentId: row.id,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (failed.length > 0) {
      throw new DomainError(
        'MODEL_MIGRATION_FAILED',
        'Nem todos os agentes foram migrados; o modelo não foi removido. Tente novamente',
        HttpStatus.BAD_GATEWAY,
        { migrated, failed },
      );
    }
    return migrated;
  }
}

const notFound = () =>
  new DomainError('MODEL_NOT_FOUND', 'Modelo não encontrado', HttpStatus.NOT_FOUND);

const duplicateCode = (code: string) =>
  new DomainError(
    'MODEL_CODE_DUPLICATE',
    `Já existe um modelo com o código ${code}`,
    HttpStatus.CONFLICT,
    {
      code,
    },
  );

const inactiveDefault = () =>
  new DomainError(
    'MODEL_INACTIVE',
    'O modelo padrão precisa estar ativo',
    HttpStatus.UNPROCESSABLE_ENTITY,
  );

const isDefault = () =>
  new DomainError(
    'MODEL_IS_DEFAULT',
    'O modelo padrão não pode ser inativado nem removido; defina outro padrão antes',
    HttpStatus.CONFLICT,
  );

const isInitial = () =>
  new DomainError(
    'MODEL_IS_INITIAL',
    'O modelo inicial de agentes novos não pode ser inativado nem removido; troque ou remova a marca antes',
    HttpStatus.CONFLICT,
  );

const inactiveInitial = () =>
  new DomainError(
    'MODEL_INACTIVE',
    'O modelo inicial de agentes novos precisa estar ativo',
    HttpStatus.UNPROCESSABLE_ENTITY,
  );

const initialLacksTools = () =>
  new DomainError(
    MODEL_LACKS_TOOLS,
    'O modelo não executa ferramentas e não pode ser o inicial: os agentes novos têm intenções',
    HttpStatus.UNPROCESSABLE_ENTITY,
  );

const internalNotDefault = () =>
  new DomainError(
    'MODEL_INTERNAL_NOT_DEFAULT',
    'Um modelo interno não pode ser o modelo padrão',
    HttpStatus.UNPROCESSABLE_ENTITY,
  );

/**
 * Restrição por portal: modelo sem restrição vale para todos; restrito só para tenant na lista
 * (sem `tenantId`, o restrito não passa).
 */
function tenantAccessFilter(tenantId: string | undefined) {
  if (!tenantId) return eq(aiModel.restrictToTenants, false);
  return or(
    eq(aiModel.restrictToTenants, false),
    sql`exists (
      select 1 from ${aiModelTenantAccess}
      where ${aiModelTenantAccess.modelId} = ${aiModel.id}
        and ${aiModelTenantAccess.tenantId} = ${tenantId}
    )`,
  );
}
