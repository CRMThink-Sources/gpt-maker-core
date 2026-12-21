import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminModelCostChange,
  AdminModelView,
  CreateInternalModelInput,
  CreateModelInput,
  ModelTenantAccessInput,
  ModelTenantAccessView,
  OpenRouterCatalogView,
  PricingSettingsInput,
  PricingSettingsView,
  RefreshModelPriceInput,
  RemoveModelInput,
  UpdateModelInput,
} from '@gptmaker/contracts';
import { eq, ne, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { agent, aiModelTenantAccess, backofficeUser } from '../../shared/database/schema/index';
import {
  type AiModel,
  InternalModelService,
  ModelCatalogService,
  PricingSettingsService,
} from '../models';
import { ModelCostInsights } from '../reconciliation';
import { AuditService } from './audit.service';

const snapshot = (model: AiModel) => ({
  displayName: model.displayName,
  creditsPerResponse: model.creditsPerResponse,
  active: model.active,
  isDefault: model.isDefault,
  isDefaultForNewAgents: model.isDefaultForNewAgents,
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const pickSettings = (view: PricingSettingsView) => ({
  creditValueBrl: view.creditValueBrl,
  usdBrl: view.usdBrl,
  marginPct: view.marginPct,
  avgInputTokens: view.avgInputTokens,
  avgOutputTokens: view.avgOutputTokens,
});

/** Foto de preço do cadastro; só existe para modelo interno. */
function toPriceSnapshot(model: AiModel): AdminModelView['priceSnapshot'] {
  if (
    model.pricePromptUsd === null ||
    model.priceCompletionUsd === null ||
    !model.priceSnapshotAt
  ) {
    return null;
  }
  return {
    pricePromptUsd: Number(model.pricePromptUsd),
    priceCompletionUsd: Number(model.priceCompletionUsd),
    contextLength: model.contextLength,
    takenAt: model.priceSnapshotAt.toISOString(),
  };
}

/**
 * Catálogo de modelos no backoffice (spec ai-model-catalog e admin-backoffice; tarefas 15.3 e
 * 14.3): as regras ficam no `ModelCatalogService` (código fixo, padrão único e ativo, histórico de
 * custo, remoção com substituto migrando os agentes); aqui só a visão do operador, com o uso e a
 * média real da reconciliação, e a auditoria.
 */
@Injectable()
export class ModelsAdminService {
  constructor(
    private readonly catalog: ModelCatalogService,
    private readonly internal: InternalModelService,
    private readonly pricing: PricingSettingsService,
    private readonly insights: ModelCostInsights,
    private readonly audit: AuditService,
    @Inject(DB) private readonly db: Database,
  ) {}

  async list(): Promise<AdminModelView[]> {
    const models = await this.catalog.list();
    const [using, tenantAccess, drifts, capabilityDrifts, insights] = await Promise.all([
      this.db
        .select({ modelId: agent.modelId, total: sql<number>`count(*)::int` })
        .from(agent)
        .where(ne(agent.status, 'DELETED'))
        .groupBy(agent.modelId),
      this.db
        .select({ modelId: aiModelTenantAccess.modelId, total: sql<number>`count(*)::int` })
        .from(aiModelTenantAccess)
        .groupBy(aiModelTenantAccess.modelId),
      this.internal.priceDrifts(models),
      this.internal.capabilitiesDrifts(models),
      this.insights.byModel(new Map(models.map((m) => [m.code, m.creditsPerResponse]))),
    ]);
    return models
      .map((model) => ({
        id: model.id,
        code: model.code,
        displayName: model.displayName,
        description: model.description,
        creditsPerResponse: model.creditsPerResponse,
        active: model.active,
        isDefault: model.isDefault,
        isDefaultForNewAgents: model.isDefaultForNewAgents,
        agentsUsing: using.find((u) => u.modelId === model.id)?.total ?? 0,
        provider: model.provider,
        openrouterModelId: model.openrouterModelId,
        restrictToTenants: model.restrictToTenants,
        tenantsAllowed: tenantAccess.find((t) => t.modelId === model.id)?.total ?? 0,
        priceSnapshot: toPriceSnapshot(model),
        priceDrift: drifts.get(model.id) ?? null,
        capabilities: model.capabilities,
        capabilitiesDrift: capabilityDrifts.get(model.id) ?? null,
        insight: insights.get(model.code) ?? {
          average: null,
          real: 0,
          responses: 0,
          suggestion: null,
          stale: false,
        },
      }))
      .sort(
        (a, b) =>
          Number(b.isDefault) - Number(a.isDefault) ||
          Number(b.active) - Number(a.active) ||
          a.creditsPerResponse - b.creditsPerResponse ||
          a.displayName.localeCompare(b.displayName),
      );
  }

  async history(modelId: string): Promise<AdminModelCostChange[]> {
    await this.catalog.get(modelId);
    const [rows, operators] = await Promise.all([
      this.catalog.costHistory(modelId),
      this.db.select({ id: backofficeUser.id, name: backofficeUser.name }).from(backofficeUser),
    ]);
    return rows.map((row) => ({
      changedAt: row.changedAt.toISOString(),
      previousCost: row.previousCost,
      newCost: row.newCost,
      changedBy: operators.find((op) => op.id === row.changedBy)?.name ?? row.changedBy,
    }));
  }

  async create(input: CreateModelInput, actor: string): Promise<AiModel> {
    const model = await this.catalog.create(input);
    await this.record(actor, 'model.created', model.id, null, {
      code: model.code,
      ...snapshot(model),
    });
    return model;
  }

  /** Catálogo do OpenRouter com preço, sugestão de créditos e se cada modelo já está cadastrado. */
  openrouterCatalog(): Promise<OpenRouterCatalogView> {
    return this.internal.catalog();
  }

  async createInternal(input: CreateInternalModelInput, actor: string): Promise<AiModel> {
    const model = await this.internal.create(input);
    await this.record(actor, 'model.created', model.id, null, {
      code: model.code,
      provider: model.provider,
      openrouterModelId: model.openrouterModelId,
      pricePromptUsd: model.pricePromptUsd,
      priceCompletionUsd: model.priceCompletionUsd,
      ...snapshot(model),
    });
    return model;
  }

  /** Atualiza o preço gravado para o atual do catálogo (e, se vier, o custo em créditos). */
  async refreshPrice(id: string, input: RefreshModelPriceInput, actor: string): Promise<AiModel> {
    const before = await this.catalog.get(id);
    const after = await this.internal.refreshPrice(id, input, actor);
    await this.record(
      actor,
      'model.price_refreshed',
      id,
      {
        ...snapshot(before),
        pricePromptUsd: before.pricePromptUsd,
        priceCompletionUsd: before.priceCompletionUsd,
      },
      {
        ...snapshot(after),
        pricePromptUsd: after.pricePromptUsd,
        priceCompletionUsd: after.priceCompletionUsd,
      },
    );
    return after;
  }

  tenantAccess(id: string): Promise<ModelTenantAccessView> {
    return this.internal.getTenantAccess(id);
  }

  async setTenantAccess(
    id: string,
    input: ModelTenantAccessInput,
    actor: string,
  ): Promise<ModelTenantAccessView> {
    const change = await this.internal.setTenantAccess(id, input, actor);
    await this.record(
      actor,
      'model.tenant_access_changed',
      id,
      { restrictToTenants: change.restrictionBefore },
      {
        restrictToTenants: change.view.restrictToTenants,
        addedTenantIds: change.added,
        removedTenantIds: change.removed,
      },
    );
    return change.view;
  }

  async pricingSettings(): Promise<PricingSettingsView> {
    return this.withOperatorName(await this.pricing.get());
  }

  async updatePricingSettings(
    input: PricingSettingsInput,
    actor: string,
  ): Promise<PricingSettingsView> {
    const before = await this.pricing.get();
    const after = await this.pricing.update(input, actor);
    await this.audit.record({
      actorId: actor,
      action: 'pricing_settings.updated',
      entityType: 'ai_pricing_setting',
      entityId: null,
      before: pickSettings(before),
      after: pickSettings(after),
    });
    return this.withOperatorName(after);
  }

  /** A tela mostra o nome do operador, não o id (como no histórico de custo). */
  private async withOperatorName(view: PricingSettingsView): Promise<PricingSettingsView> {
    if (!view.updatedBy || !UUID.test(view.updatedBy)) return view;
    const [operator] = await this.db
      .select({ name: backofficeUser.name })
      .from(backofficeUser)
      .where(eq(backofficeUser.id, view.updatedBy));
    return { ...view, updatedBy: operator?.name ?? view.updatedBy };
  }

  async update(id: string, input: UpdateModelInput, actor: string): Promise<AiModel> {
    const before = await this.catalog.get(id);
    const after = await this.catalog.update(id, input, actor);
    await this.record(actor, 'model.updated', id, snapshot(before), snapshot(after));
    return after;
  }

  async setInitialForNewAgents(id: string, actor: string): Promise<AiModel> {
    const previous = (await this.catalog.list()).find((model) => model.isDefaultForNewAgents);
    const model = (await this.catalog.setInitialForNewAgents(id))!;
    await this.record(
      actor,
      'model.initial_set',
      id,
      previous ? { modelId: previous.id } : null,
      snapshot(model),
    );
    return model;
  }

  /** Sem modelo marcado não há o que limpar, então nada é auditado. */
  async clearInitialForNewAgents(actor: string): Promise<void> {
    const previous = (await this.catalog.list()).find((model) => model.isDefaultForNewAgents);
    if (!previous) return;
    await this.catalog.setInitialForNewAgents(null);
    await this.record(actor, 'model.initial_cleared', previous.id, snapshot(previous), null);
  }

  async setDefault(id: string, actor: string): Promise<AiModel> {
    const model = await this.catalog.setDefault(id);
    await this.record(actor, 'model.default_set', id, null, snapshot(model));
    return model;
  }

  async setActive(id: string, active: boolean, actor: string): Promise<AiModel> {
    const model = active ? await this.catalog.activate(id) : await this.catalog.deactivate(id);
    await this.record(
      actor,
      active ? 'model.activated' : 'model.deactivated',
      id,
      null,
      snapshot(model),
    );
    return model;
  }

  async remove(
    id: string,
    input: RemoveModelInput,
    actor: string,
  ): Promise<{ migratedAgents: number }> {
    const before = await this.catalog.get(id);
    const result = await this.catalog.remove(id, input);
    await this.record(actor, 'model.removed', id, snapshot(before), {
      replacementModelId: input.replacementModelId ?? null,
      migratedAgents: result.migratedAgents,
    });
    return result;
  }

  private record(actor: string, action: string, id: string, before: unknown, after: unknown) {
    return this.audit.record({
      actorId: actor,
      action,
      entityType: 'ai_model',
      entityId: id,
      before,
      after,
    });
  }
}
