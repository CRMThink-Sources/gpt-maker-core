import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  createInternalModelSchema,
  modelTenantAccessSchema,
  refreshModelPriceSchema,
  type CreateInternalModelInput,
  type ModelCapabilitiesDrift,
  type ModelPriceDrift,
  type ModelTenantAccessInput,
  type ModelTenantAccessView,
  type OpenRouterCatalogView,
  type RefreshModelPriceInput,
} from '@gptmaker/contracts';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import {
  aiModel,
  aiModelCostHistory,
  aiModelTenantAccess,
  tenant,
} from '../../shared/database/schema/index';
import { DomainError } from '../../shared/http/api-exception.filter';
import { detectCapabilitiesDrift } from './capabilities-drift';
import { suggestCredits } from './credit-suggestion';
import type { AiModel } from './model-catalog.service';
import { OpenRouterCatalogService } from './openrouter/openrouter-catalog.service';
import type { NormalizedOpenRouterModel } from './openrouter/openrouter.normalize';
import { isForeignKeyViolation, isUniqueViolation } from './pg-errors';
import { detectPriceDrift } from './price-drift';
import { PricingSettingsService } from './pricing-settings.service';

/** Resultado de trocar a lista de portais: o que entrou e o que saiu, para a auditoria. */
export interface TenantAccessChange {
  view: ModelTenantAccessView;
  added: string[];
  removed: string[];
  restrictionBefore: boolean;
}

const notInternal = () =>
  new DomainError(
    'MODEL_NOT_INTERNAL',
    'Esta operação vale só para modelos internos (OpenRouter)',
    HttpStatus.UNPROCESSABLE_ENTITY,
  );

/**
 * Modelos internos via OpenRouter (spec openrouter-models): cadastro com preço gravado pelo
 * servidor a partir do catálogo (design D7), reajuste explícito do preço, liberação por portal
 * (design D2) e aviso de divergência (design D8). Autorização na borda HTTP do backoffice;
 * `actor` identifica o autor (`operator:<id>`).
 */
@Injectable()
export class InternalModelService {
  private readonly logger = new Logger(InternalModelService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly openrouter: OpenRouterCatalogService,
    private readonly pricing: PricingSettingsService,
  ) {}

  /** Catálogo para a tela de cadastro: preço, disponibilidade, se já está cadastrado e a sugestão. */
  async catalog(): Promise<OpenRouterCatalogView> {
    const [snapshot, settings, registered] = await Promise.all([
      this.openrouter.get(),
      this.pricing.values(),
      this.db
        .select({ id: aiModel.openrouterModelId })
        .from(aiModel)
        .where(and(eq(aiModel.provider, 'openrouter'), isNull(aiModel.deletedAt))),
    ]);
    const registeredIds = new Set(registered.map((row) => row.id));
    return {
      stale: snapshot.stale,
      fetchedAt: snapshot.fetchedAt.toISOString(),
      items: snapshot.models.map((item) => ({
        id: item.id,
        name: item.name,
        contextLength: item.contextLength,
        pricePromptUsd: item.pricePromptUsd,
        priceCompletionUsd: item.priceCompletionUsd,
        available: item.available,
        // Cache anterior à mudança pode não trazer o campo: desconhecido, não ausente.
        capabilities: item.capabilities ?? null,
        registered: registeredIds.has(item.id),
        suggestion: item.available
          ? suggestCredits(
              {
                pricePromptUsd: item.pricePromptUsd!,
                priceCompletionUsd: item.priceCompletionUsd!,
              },
              settings,
            )
          : null,
      })),
    };
  }

  /**
   * Cadastra o modelo. Preço, contexto e data vêm do catálogo obtido AQUI, nunca do corpo; `code`
   * recebe o id do OpenRouter; nunca é padrão. Id inexistente, sem preço ou já cadastrado recusa.
   */
  async create(raw: CreateInternalModelInput): Promise<AiModel> {
    const input = createInternalModelSchema.parse(raw);
    const item = await this.findInCatalog(input.openrouterModelId);
    if (!item) {
      throw new DomainError(
        'OPENROUTER_MODEL_NOT_FOUND',
        'Esse modelo não existe no catálogo do OpenRouter',
        HttpStatus.UNPROCESSABLE_ENTITY,
        { openrouterModelId: input.openrouterModelId },
      );
    }
    if (!item.available) {
      throw new DomainError(
        'OPENROUTER_MODEL_UNAVAILABLE',
        'O OpenRouter não informou um preço válido para esse modelo; ele não pode ser cadastrado',
        HttpStatus.UNPROCESSABLE_ENTITY,
        { openrouterModelId: input.openrouterModelId },
      );
    }
    const [existing] = await this.db
      .select({ id: aiModel.id })
      .from(aiModel)
      .where(and(eq(aiModel.openrouterModelId, item.id), isNull(aiModel.deletedAt)));
    if (existing) throw alreadyRegistered(item.id);

    try {
      const [row] = await this.db
        .insert(aiModel)
        .values({
          code: item.id,
          displayName: input.displayName,
          description: input.description ?? null,
          creditsPerResponse: input.creditsPerResponse,
          active: input.active,
          isDefault: false,
          provider: 'openrouter',
          openrouterModelId: item.id,
          ...snapshotColumns(item),
          ...capabilityColumns(item),
        })
        .returning();
      return row!;
    } catch (error) {
      if (
        isUniqueViolation(error, 'ai_model_openrouter_id_uq') ||
        isUniqueViolation(error, 'ai_model_code_uq')
      ) {
        throw alreadyRegistered(item.id);
      }
      throw error;
    }
  }

  /**
   * Reajuste explícito: o preço gravado passa a ser o atual do catálogo e, se informado, o custo
   * em créditos também (com histórico). O preço NUNCA muda sem esta chamada do operador.
   */
  async refreshPrice(id: string, raw: RefreshModelPriceInput, actor: string): Promise<AiModel> {
    const input = refreshModelPriceSchema.parse(raw);
    const current = await this.getInternal(id);
    const item = await this.findInCatalog(current.openrouterModelId!);
    if (!item?.available) {
      throw new DomainError(
        'OPENROUTER_MODEL_UNAVAILABLE',
        'O OpenRouter não tem preço válido para esse modelo agora; não há o que atualizar',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    return this.db.transaction(async (tx) => {
      // Relê com trava de linha: dois reajustes (ou um `update` de custo) simultâneos não gravam um
      // `previousCost` desatualizado no histórico, como já faz `ModelCatalogService.update`.
      const [locked] = await tx
        .select()
        .from(aiModel)
        .where(and(eq(aiModel.id, id), isNull(aiModel.deletedAt)))
        .for('update');
      if (!locked) {
        throw new DomainError('MODEL_NOT_FOUND', 'Modelo não encontrado', HttpStatus.NOT_FOUND);
      }
      const costChanged =
        input.creditsPerResponse !== undefined &&
        input.creditsPerResponse !== locked.creditsPerResponse;
      const [row] = await tx
        .update(aiModel)
        .set({
          ...snapshotColumns(item),
          ...capabilityColumns(item),
          ...(costChanged ? { creditsPerResponse: input.creditsPerResponse } : {}),
        })
        .where(eq(aiModel.id, id))
        .returning();
      if (costChanged) {
        await tx.insert(aiModelCostHistory).values({
          modelId: id,
          previousCost: locked.creditsPerResponse,
          newCost: input.creditsPerResponse!,
          changedBy: actor,
        });
      }
      this.logger.log(
        { modelId: id, openrouterModelId: item.id, costChanged, actor },
        'preço gravado do modelo interno atualizado',
      );
      return row!;
    });
  }

  /** Avisos de divergência por modelo; vazio quando o catálogo está indisponível (spec). */
  async priceDrifts(models: AiModel[]): Promise<Map<string, ModelPriceDrift>> {
    const internal = models.filter(
      (model) => model.provider === 'openrouter' && model.pricePromptUsd !== null,
    );
    const drifts = new Map<string, ModelPriceDrift>();
    if (internal.length === 0) return drifts;
    const [snapshot, settings] = await Promise.all([
      this.openrouter.getOrNull(),
      this.pricing.values(),
    ]);
    if (!snapshot) return drifts;
    const byId = new Map(snapshot.models.map((item) => [item.id, item]));
    for (const model of internal) {
      const drift = detectPriceDrift(
        {
          pricePromptUsd: model.pricePromptUsd!,
          priceCompletionUsd: model.priceCompletionUsd!,
        },
        byId.get(model.openrouterModelId!),
        settings,
      );
      if (drift) drifts.set(model.id, drift);
    }
    return drifts;
  }

  /** Avisos de divergência de capacidades; vazio quando o catálogo está indisponível (spec). */
  async capabilitiesDrifts(models: AiModel[]): Promise<Map<string, ModelCapabilitiesDrift>> {
    const internal = models.filter((model) => model.provider === 'openrouter');
    const drifts = new Map<string, ModelCapabilitiesDrift>();
    if (internal.length === 0) return drifts;
    const snapshot = await this.openrouter.getOrNull();
    if (!snapshot) return drifts;
    const byId = new Map(snapshot.models.map((item) => [item.id, item]));
    for (const model of internal) {
      const drift = detectCapabilitiesDrift(model.capabilities, byId.get(model.openrouterModelId!));
      if (drift) drifts.set(model.id, drift);
    }
    return drifts;
  }

  async getTenantAccess(modelId: string): Promise<ModelTenantAccessView> {
    const model = await this.getInternal(modelId);
    const tenants = await this.db
      .select({ id: tenant.id, name: tenant.domain })
      .from(aiModelTenantAccess)
      .innerJoin(tenant, eq(tenant.id, aiModelTenantAccess.tenantId))
      .where(eq(aiModelTenantAccess.modelId, modelId))
      .orderBy(asc(tenant.domain));
    return { restrictToTenants: model.restrictToTenants, tenants };
  }

  /**
   * Troca a restrição e a lista de portais. A lista é preservada quando a restrição é desligada
   * (religar volta a valer), e tenant inexistente recusa tudo. Devolve o que entrou e saiu.
   */
  async setTenantAccess(
    modelId: string,
    raw: ModelTenantAccessInput,
    actor: string,
  ): Promise<TenantAccessChange> {
    const input = modelTenantAccessSchema.parse(raw);
    const tenantIds = [...new Set(input.tenantIds)];
    const model = await this.getInternal(modelId);

    if (tenantIds.length > 0) {
      const found = await this.db
        .select({ id: tenant.id })
        .from(tenant)
        .where(inArray(tenant.id, tenantIds));
      const foundIds = new Set(found.map((row) => row.id));
      const unknown = tenantIds.filter((tenantId) => !foundIds.has(tenantId));
      if (unknown.length > 0) {
        throw new DomainError(
          'TENANT_NOT_FOUND',
          'Há portais na lista que não existem',
          HttpStatus.UNPROCESSABLE_ENTITY,
          { tenantIds: unknown },
        );
      }
    }

    let change: { added: string[]; removed: string[]; restrictionBefore: boolean };
    try {
      change = await this.db.transaction(async (tx) => {
        // A restrição anterior sai da linha travada: é ela que vai para a auditoria.
        const [locked] = await tx
          .select({ restrictToTenants: aiModel.restrictToTenants })
          .from(aiModel)
          .where(eq(aiModel.id, modelId))
          .for('update');
        const before = await tx
          .select({ tenantId: aiModelTenantAccess.tenantId })
          .from(aiModelTenantAccess)
          .where(eq(aiModelTenantAccess.modelId, modelId));
        const beforeIds = new Set(before.map((row) => row.tenantId));
        const afterIds = new Set(tenantIds);
        const toAdd = tenantIds.filter((tenantId) => !beforeIds.has(tenantId));
        const toRemove = [...beforeIds].filter((tenantId) => !afterIds.has(tenantId));

        if (toRemove.length > 0) {
          await tx
            .delete(aiModelTenantAccess)
            .where(
              and(
                eq(aiModelTenantAccess.modelId, modelId),
                inArray(aiModelTenantAccess.tenantId, toRemove),
              ),
            );
        }
        if (toAdd.length > 0) {
          await tx
            .insert(aiModelTenantAccess)
            .values(toAdd.map((tenantId) => ({ modelId, tenantId, createdBy: actor })));
        }
        await tx
          .update(aiModel)
          .set({ restrictToTenants: input.restrictToTenants })
          .where(eq(aiModel.id, modelId));
        return {
          added: toAdd,
          removed: toRemove,
          restrictionBefore: locked?.restrictToTenants ?? model.restrictToTenants,
        };
      });
    } catch (error) {
      // Portal apagado entre a conferência e a gravação: erro claro em vez de 500.
      if (isForeignKeyViolation(error, 'ai_model_tenant_access_tenant_id_tenant_id_fk')) {
        throw new DomainError(
          'TENANT_NOT_FOUND',
          'Há portais na lista que não existem',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      throw error;
    }

    return {
      view: await this.getTenantAccess(modelId),
      added: change.added,
      removed: change.removed,
      restrictionBefore: change.restrictionBefore,
    };
  }

  private async findInCatalog(
    openrouterModelId: string,
  ): Promise<NormalizedOpenRouterModel | undefined> {
    const snapshot = await this.openrouter.get();
    return snapshot.models.find((item) => item.id === openrouterModelId);
  }

  private async getInternal(id: string): Promise<AiModel> {
    const [row] = await this.db
      .select()
      .from(aiModel)
      .where(and(eq(aiModel.id, id), isNull(aiModel.deletedAt)));
    if (!row) {
      throw new DomainError('MODEL_NOT_FOUND', 'Modelo não encontrado', HttpStatus.NOT_FOUND);
    }
    if (row.provider !== 'openrouter') throw notInternal();
    return row;
  }
}

const alreadyRegistered = (openrouterModelId: string) =>
  new DomainError(
    'MODEL_ALREADY_REGISTERED',
    'Esse modelo do OpenRouter já está cadastrado',
    HttpStatus.CONFLICT,
    { openrouterModelId },
  );

/** Foto de preço gravada a partir do catálogo (numeric com 12 casas, USD por token). */
function snapshotColumns(item: NormalizedOpenRouterModel) {
  return {
    pricePromptUsd: item.pricePromptUsd!.toFixed(12),
    priceCompletionUsd: item.priceCompletionUsd!.toFixed(12),
    contextLength: item.contextLength,
    priceSnapshotAt: new Date(),
  };
}

/**
 * Foto das capacidades (spec openrouter-models). Catálogo sem `supported_parameters` não toca no
 * que já está gravado: desconhecido nunca apaga uma capacidade conhecida.
 */
function capabilityColumns(item: NormalizedOpenRouterModel) {
  const capabilities = item.capabilities ?? null;
  if (!capabilities) return {};
  return {
    capabilities,
    supportsTools: capabilities.supportsTools,
    capabilitiesSnapshotAt: new Date(),
  };
}
