import { randomBytes, randomUUID } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { and, eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../../src/config/env';
import { AuditService } from '../../src/modules/backoffice/audit.service';
import { ModelsAdminService } from '../../src/modules/backoffice/models-admin.service';
import { OperatorService } from '../../src/modules/backoffice/operator.service';
import type { GptMakerClient } from '../../src/modules/gptmaker/gptmaker.client';
import { InternalModelService } from '../../src/modules/models/internal-model.service';
import { ModelCatalogService } from '../../src/modules/models/model-catalog.service';
import { PricingSettingsService } from '../../src/modules/models/pricing-settings.service';
import { ModelCostInsights } from '../../src/modules/reconciliation/model-cost-insights';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { catalogModel, FakeOpenRouterCatalog } from '../support/openrouter';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const {
  agent,
  aiModel,
  aiModelCostHistory,
  aiModelTenantAccess,
  auditLog,
  planAllowedModel,
  planEntitlement,
  tenant,
} = schema;

const MINI = 'openai/gpt-4.1-mini';
const BIG = 'anthropic/claude-opus';

/** Modelos internos via OpenRouter (spec openrouter-models), no nível do serviço. */
describe('modelos internos (OpenRouter)', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let openrouter: FakeOpenRouterCatalog;
  let catalog: ModelCatalogService;
  let internal: InternalModelService;
  let admin: ModelsAdminService;
  let actor: string;
  let gptmakerModelId: string;

  const errorOf = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    openrouter = new FakeOpenRouterCatalog();
    const pricing = new PricingSettingsService(db);
    catalog = new ModelCatalogService(db, {
      updateAgentSettings: async () => undefined,
    } as unknown as GptMakerClient);
    internal = new InternalModelService(db, openrouter.asService(), pricing);
    admin = new ModelsAdminService(
      catalog,
      internal,
      pricing,
      new ModelCostInsights({ RECONCILIATION_TIMEZONE: 'America/Sao_Paulo' } as Env, db),
      new AuditService(db),
      db,
    );
    actor = (
      await new OperatorService(db).create({ email: 'ana@empresa.com', name: 'Ana', role: 'ADMIN' })
    ).operator.id;
  });

  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  beforeEach(async () => {
    openrouter.down = false;
    openrouter.models = [
      catalogModel(MINI),
      catalogModel(BIG, { prompt: 15, completion: 75 }),
      catalogModel('openrouter/auto', null),
    ];
    // Estado limpo a cada teste, preservando operador e o modelo do GPTMaker de apoio.
    await db.delete(aiModelTenantAccess);
    await db.delete(agent);
    await db.delete(planAllowedModel);
    await db.delete(aiModelCostHistory);
    await db.delete(aiModel).where(eq(aiModel.provider, 'openrouter'));
    const [existing] = await db.select().from(aiModel).where(eq(aiModel.code, 'GPT_BASE'));
    gptmakerModelId =
      existing?.id ??
      (
        await db
          .insert(aiModel)
          .values({ code: 'GPT_BASE', displayName: 'Base', creditsPerResponse: 1, isDefault: true })
          .returning()
      )[0]!.id;
    await db
      .update(aiModel)
      .set({ restrictToTenants: false })
      .where(eq(aiModel.id, gptmakerModelId));
  });

  async function newTenant() {
    const code = randomBytes(4).toString('hex');
    const [row] = await db
      .insert(tenant)
      .values({
        installationId: code,
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
      })
      .returning();
    return row!;
  }

  const register = (openrouterModelId = MINI, creditsPerResponse = 2) =>
    internal.create({
      openrouterModelId,
      displayName: `Interno ${openrouterModelId}`,
      creditsPerResponse,
    });

  const auditOf = (action: string) => db.select().from(auditLog).where(eq(auditLog.action, action));

  describe('cadastro', () => {
    it('grava o preço do catálogo, usa o id do OpenRouter como code e nunca é padrão', async () => {
      const model = await register(MINI, 3);

      expect(model).toMatchObject({
        provider: 'openrouter',
        code: MINI,
        openrouterModelId: MINI,
        creditsPerResponse: 3,
        isDefault: false,
        restrictToTenants: false,
        contextLength: 128_000,
      });
      expect(Number(model.pricePromptUsd)).toBe(0.0000004);
      expect(Number(model.priceCompletionUsd)).toBe(0.0000016);
      expect(model.priceSnapshotAt).toBeInstanceOf(Date);
    });

    it('ignora preço enviado pela tela e grava o do catálogo', async () => {
      const model = await internal.create({
        openrouterModelId: MINI,
        displayName: 'Interno',
        creditsPerResponse: 1,
        pricePromptUsd: 999,
        priceCompletionUsd: 999,
      } as never);
      expect(Number(model.pricePromptUsd)).toBe(0.0000004);
    });

    it('recusa duplicado entre os não removidos e permite recadastrar depois de remover', async () => {
      const first = await register();
      expect(await errorOf(register())).toMatchObject({ code: 'MODEL_ALREADY_REGISTERED' });

      await catalog.remove(first.id);
      const again = await register();
      expect(again.id).not.toBe(first.id);
    });

    it('recusa id que não existe no catálogo', async () => {
      expect(await errorOf(register('openai/nao-existe'))).toMatchObject({
        code: 'OPENROUTER_MODEL_NOT_FOUND',
      });
    });

    it('recusa modelo sem preço válido', async () => {
      expect(await errorOf(register('openrouter/auto'))).toMatchObject({
        code: 'OPENROUTER_MODEL_UNAVAILABLE',
      });
    });

    it('com o catálogo fora do ar o cadastro falha claro e o resto do catálogo segue funcionando', async () => {
      openrouter.down = true;
      expect(await errorOf(register())).toMatchObject({ code: 'OPENROUTER_CATALOG_UNAVAILABLE' });
      expect((await admin.list()).length).toBeGreaterThan(0);
    });

    it('os modelos do GPTMaker seguem como estão na listagem do backoffice', async () => {
      const views = await admin.list();
      const base = views.find((v) => v.id === gptmakerModelId)!;
      expect(base).toMatchObject({
        provider: 'gptmaker',
        openrouterModelId: null,
        restrictToTenants: false,
        priceSnapshot: null,
        priceDrift: null,
      });
    });

    it('registra o cadastro na auditoria', async () => {
      const model = await admin.createInternal(
        { openrouterModelId: MINI, displayName: 'Interno', creditsPerResponse: 1 },
        actor,
      );
      const rows = (await auditOf('model.created')).filter((r) => r.entityId === model.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.after).toMatchObject({ provider: 'openrouter', openrouterModelId: MINI });
    });
  });

  describe('catálogo para a tela', () => {
    it('mostra preço, sugestão e se o modelo já está cadastrado; modelo sem preço vem indisponível', async () => {
      await register(MINI);
      const view = await internal.catalog();

      const mini = view.items.find((i) => i.id === MINI)!;
      expect(mini).toMatchObject({ registered: true, available: true });
      expect(mini.suggestion?.credits).toBeGreaterThanOrEqual(1);
      const big = view.items.find((i) => i.id === BIG)!;
      expect(big.registered).toBe(false);
      expect(big.suggestion!.credits).toBeGreaterThan(mini.suggestion!.credits);
      const auto = view.items.find((i) => i.id === 'openrouter/auto')!;
      expect(auto).toMatchObject({ available: false, suggestion: null });
    });
  });

  describe('divergência de preço', () => {
    it('avisa quando o preço subiu, sem mudar o custo nem o preço gravado', async () => {
      const model = await register(MINI, 2);
      openrouter.models = [catalogModel(MINI, { prompt: 15, completion: 75 })];

      const view = (await admin.list()).find((v) => v.id === model.id)!;

      expect(view.priceDrift).toMatchObject({
        currentPromptUsd: 15 / 1_000_000,
        currentCompletionUsd: 75 / 1_000_000,
      });
      expect(view.priceDrift!.suggestedCredits).toBeGreaterThan(2);
      expect(view.creditsPerResponse).toBe(2);
      expect(view.priceSnapshot?.pricePromptUsd).toBe(0.0000004);
    });

    it('não avisa com o preço igual nem com o catálogo indisponível', async () => {
      const model = await register(MINI);
      expect((await admin.list()).find((v) => v.id === model.id)!.priceDrift).toBeNull();

      openrouter.models = [catalogModel(MINI, { prompt: 15, completion: 75 })];
      openrouter.down = true;
      expect((await admin.list()).find((v) => v.id === model.id)!.priceDrift).toBeNull();
    });

    it('o reajuste atualiza o preço gravado, o custo e o histórico, e o aviso some', async () => {
      const model = await register(MINI, 2);
      openrouter.models = [catalogModel(MINI, { prompt: 15, completion: 75 })];
      const before = model.priceSnapshotAt!;

      const after = await admin.refreshPrice(model.id, { creditsPerResponse: 9 }, actor);

      expect(after.creditsPerResponse).toBe(9);
      expect(Number(after.pricePromptUsd)).toBe(15 / 1_000_000);
      expect(after.priceSnapshotAt!.getTime()).toBeGreaterThanOrEqual(before.getTime());
      const history = await db
        .select()
        .from(aiModelCostHistory)
        .where(eq(aiModelCostHistory.modelId, model.id));
      expect(history).toMatchObject([{ previousCost: 2, newCost: 9, changedBy: actor }]);
      expect((await admin.list()).find((v) => v.id === model.id)!.priceDrift).toBeNull();
      expect((await auditOf('model.price_refreshed')).length).toBeGreaterThan(0);
    });

    it('reajustar sem informar créditos mantém o custo e não cria histórico', async () => {
      const model = await register(MINI, 2);
      openrouter.models = [catalogModel(MINI, { prompt: 15, completion: 75 })];

      const after = await internal.refreshPrice(model.id, {}, actor);

      expect(after.creditsPerResponse).toBe(2);
      expect(
        await db.select().from(aiModelCostHistory).where(eq(aiModelCostHistory.modelId, model.id)),
      ).toHaveLength(0);
    });

    it('reajuste de modelo do GPTMaker é recusado', async () => {
      expect(await errorOf(internal.refreshPrice(gptmakerModelId, {}, actor))).toMatchObject({
        code: 'MODEL_NOT_INTERNAL',
      });
    });
  });

  describe('capacidades', () => {
    const withTools = {
      supportsTools: true,
      reasoning: false,
      structuredOutputs: false,
      parameters: ['tools'],
      inputModalities: ['text'],
      outputModalities: ['text'],
    };
    const withoutTools = { ...withTools, supportsTools: false, parameters: ['temperature'] };
    const catalogWith = (capabilities: typeof withTools | null) => [
      catalogModel(MINI, undefined, { capabilities }),
    ];

    it('cadastro grava as capacidades do catálogo do servidor, ignorando as da tela', async () => {
      openrouter.models = catalogWith(withTools);
      const model = await internal.create({
        openrouterModelId: MINI,
        displayName: 'Interno',
        creditsPerResponse: 1,
        capabilities: withoutTools,
        supportsTools: false,
      } as never);

      expect(model.supportsTools).toBe(true);
      expect(model.capabilities).toEqual(withTools);
      expect(model.capabilitiesSnapshotAt).toBeInstanceOf(Date);
    });

    it('catálogo sem capacidades informadas grava desconhecido (null)', async () => {
      const model = await register(MINI);
      expect(model.supportsTools).toBeNull();
      expect(model.capabilities).toBeNull();
      expect(model.capabilitiesSnapshotAt).toBeNull();
    });

    it('modelo do GPTMaker segue sem capacidades na listagem', async () => {
      const view = (await admin.list()).find((v) => v.id === gptmakerModelId)!;
      expect(view.capabilities).toBeNull();
      expect(view.capabilitiesDrift).toBeNull();
    });

    it('avisa a perda de ferramentas sem mudar o gravado e some após atualizar', async () => {
      openrouter.models = catalogWith(withTools);
      const model = await register(MINI, 2);
      openrouter.models = catalogWith(withoutTools);

      const drifted = (await admin.list()).find((v) => v.id === model.id)!;
      expect(drifted.capabilities?.supportsTools).toBe(true);
      expect(drifted.capabilitiesDrift).toMatchObject({ lostTools: true, removed: ['tools'] });

      const after = await admin.refreshPrice(model.id, {}, actor);

      expect(after.supportsTools).toBe(false);
      expect(after.creditsPerResponse).toBe(2);
      expect(
        await db.select().from(aiModelCostHistory).where(eq(aiModelCostHistory.modelId, model.id)),
      ).toHaveLength(0);
      expect((await admin.list()).find((v) => v.id === model.id)!.capabilitiesDrift).toBeNull();
    });

    it('modelo anterior às capacidades gera aviso e recebe a primeira foto na atualização', async () => {
      const model = await register(MINI);
      openrouter.models = catalogWith(withTools);

      const view = (await admin.list()).find((v) => v.id === model.id)!;
      expect(view.capabilitiesDrift).toMatchObject({ recorded: false, lostTools: false });

      const after = await internal.refreshPrice(model.id, {}, actor);
      expect(after.supportsTools).toBe(true);
    });

    it('atualizar com o catálogo sem capacidades não apaga as gravadas', async () => {
      openrouter.models = catalogWith(withTools);
      const model = await register(MINI);
      openrouter.models = catalogWith(null);

      const after = await internal.refreshPrice(model.id, {}, actor);

      expect(after.supportsTools).toBe(true);
      expect(after.capabilities).toEqual(withTools);
    });

    it('catálogo indisponível não gera aviso de capacidades', async () => {
      openrouter.models = catalogWith(withTools);
      const model = await register(MINI);
      openrouter.models = catalogWith(withoutTools);
      openrouter.down = true;
      expect((await admin.list()).find((v) => v.id === model.id)!.capabilitiesDrift).toBeNull();
    });
  });

  describe('liberação por portal', () => {
    it('liga a restrição com a lista, devolve o que entrou e saiu e audita', async () => {
      const model = await register();
      const [a, b, c] = [await newTenant(), await newTenant(), await newTenant()];

      await admin.setTenantAccess(
        model.id,
        { restrictToTenants: true, tenantIds: [a.id, b.id] },
        actor,
      );
      const view = await admin.setTenantAccess(
        model.id,
        { restrictToTenants: true, tenantIds: [b.id, c.id] },
        actor,
      );

      expect(view.restrictToTenants).toBe(true);
      expect(view.tenants.map((t) => t.id).sort()).toEqual([b.id, c.id].sort());
      const rows = (await auditOf('model.tenant_access_changed')).filter(
        (r) => r.entityId === model.id,
      );
      expect(rows).toHaveLength(2);
      expect(rows[1]?.after).toMatchObject({
        restrictToTenants: true,
        addedTenantIds: [c.id],
        removedTenantIds: [a.id],
      });
      expect((await admin.list()).find((v) => v.id === model.id)!.tenantsAllowed).toBe(2);
    });

    it('desligar a restrição preserva a lista para quando for religada', async () => {
      const model = await register();
      const a = await newTenant();
      await internal.setTenantAccess(
        model.id,
        { restrictToTenants: true, tenantIds: [a.id] },
        actor,
      );

      const off = await internal.setTenantAccess(
        model.id,
        { restrictToTenants: false, tenantIds: [a.id] },
        actor,
      );

      expect(off.view.restrictToTenants).toBe(false);
      expect(off.view.tenants.map((t) => t.id)).toEqual([a.id]);
    });

    it('recusa portal que não existe e não altera nada', async () => {
      const model = await register();
      const error = await errorOf(
        internal.setTenantAccess(
          model.id,
          { restrictToTenants: true, tenantIds: [randomUUID()] },
          actor,
        ),
      );
      expect(error).toMatchObject({ code: 'TENANT_NOT_FOUND' });
      expect((await internal.getTenantAccess(model.id)).restrictToTenants).toBe(false);
    });

    it('vale só para modelo interno', async () => {
      expect(
        await errorOf(
          internal.setTenantAccess(
            gptmakerModelId,
            { restrictToTenants: true, tenantIds: [] },
            actor,
          ),
        ),
      ).toMatchObject({ code: 'MODEL_NOT_INTERNAL' });
    });

    // A regra de acesso é a mesma para qualquer modelo; testada num modelo do GPTMaker porque, com a
    // guarda ligada, modelo interno nunca chega a ser acessível (veja "guarda" abaixo).
    describe('regra de acesso (plano E lista de portais)', () => {
      async function planFor(modelId: string, allow: boolean) {
        const planSpaId = `plan-${randomUUID()}`;
        await db
          .insert(planEntitlement)
          .values({ planSpaId, planType: 'subscription', creditsPerCycle: 1000 });
        if (allow) await db.insert(planAllowedModel).values({ planSpaId, modelId });
        return planSpaId;
      }

      it('com restrição, só o portal da lista acessa; os demais não', async () => {
        const [listed, other] = [await newTenant(), await newTenant()];
        const plan = await planFor(gptmakerModelId, true);
        await db
          .update(aiModel)
          .set({ restrictToTenants: true })
          .where(eq(aiModel.id, gptmakerModelId));
        await db
          .insert(aiModelTenantAccess)
          .values({ modelId: gptmakerModelId, tenantId: listed.id, createdBy: actor });

        expect(await catalog.isAllowedForTenant(plan, listed.id, gptmakerModelId)).toBe(true);
        expect(await catalog.isAllowedForTenant(plan, other.id, gptmakerModelId)).toBe(false);
        expect((await catalog.listAllowedForPlan(plan, listed.id)).map((m) => m.id)).toEqual([
          gptmakerModelId,
        ]);
        expect(await catalog.listAllowedForPlan(plan, other.id)).toEqual([]);
        expect(await catalog.listAllowedForPlan(plan)).toEqual([]);
      });

      it('portal na lista com plano que não permite o modelo não acessa', async () => {
        const listed = await newTenant();
        const plan = await planFor(gptmakerModelId, false);
        await db
          .update(aiModel)
          .set({ restrictToTenants: true })
          .where(eq(aiModel.id, gptmakerModelId));
        await db
          .insert(aiModelTenantAccess)
          .values({ modelId: gptmakerModelId, tenantId: listed.id, createdBy: actor });

        expect(await catalog.isAllowedForTenant(plan, listed.id, gptmakerModelId)).toBe(false);
      });

      it('sem restrição o acesso segue só o plano, mesmo com a lista preenchida', async () => {
        const [listed, other] = [await newTenant(), await newTenant()];
        const plan = await planFor(gptmakerModelId, true);
        await db
          .insert(aiModelTenantAccess)
          .values({ modelId: gptmakerModelId, tenantId: listed.id, createdBy: actor });

        expect(await catalog.isAllowedForTenant(plan, listed.id, gptmakerModelId)).toBe(true);
        expect(await catalog.isAllowedForTenant(plan, other.id, gptmakerModelId)).toBe(true);
      });
    });
  });

  describe('guarda até o motor existir', () => {
    it('modelo interno liberado no plano não aparece nas listagens nem é permitido ao tenant', async () => {
      const model = await register();
      const t = await newTenant();
      const planSpaId = `plan-${randomUUID()}`;
      await db
        .insert(planEntitlement)
        .values({ planSpaId, planType: 'subscription', creditsPerCycle: 1000 });
      await db.insert(planAllowedModel).values({ planSpaId, modelId: model.id });

      expect(await catalog.listAllowedForPlan(planSpaId, t.id)).toEqual([]);
      expect(await catalog.isAllowedForPlan(planSpaId, model.id)).toBe(false);
      expect(await catalog.isAllowedForTenant(planSpaId, t.id, model.id)).toBe(false);
    });

    it('modelo interno não pode ser o padrão', async () => {
      const model = await register();
      expect(await errorOf(catalog.setDefault(model.id))).toMatchObject({
        code: 'MODEL_INTERNAL_NOT_DEFAULT',
      });
      const [stillDefault] = await db
        .select()
        .from(aiModel)
        .where(and(eq(aiModel.isDefault, true), eq(aiModel.id, gptmakerModelId)));
      expect(stillDefault).toBeDefined();
    });

    it('ao remover um modelo em uso, o substituto não pode ser interno', async () => {
      const internalModel = await register();
      const t = await newTenant();
      const [old] = await db
        .insert(aiModel)
        .values({
          code: `GPT_OLD_${randomBytes(2).toString('hex')}`,
          displayName: 'Velho',
          creditsPerResponse: 1,
        })
        .returning();
      await db.insert(agent).values({
        tenantId: t.id,
        gptmakerAgentId: `gm-${randomUUID()}`,
        name: 'Bot',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId: old!.id,
        webhookTokenHash: randomUUID(),
      });

      const error = await errorOf(
        catalog.remove(old!.id, { replacementModelId: internalModel.id }),
      );

      expect(error).toMatchObject({ code: 'REPLACEMENT_MODEL_INVALID' });
    });

    it('remover um modelo interno não migra agentes e o preserva no histórico como removido', async () => {
      const model = await register();
      await expect(catalog.remove(model.id)).resolves.toEqual({ migratedAgents: 0 });
      const [row] = await db.select().from(aiModel).where(eq(aiModel.id, model.id));
      expect(row?.deletedAt).toBeInstanceOf(Date);
    });
  });

  describe('parâmetros de preço', () => {
    it('registra a alteração na auditoria com os valores antes e depois', async () => {
      await admin.updatePricingSettings(
        {
          creditValueBrl: 0.0788,
          usdBrl: 6,
          marginPct: 120,
          avgInputTokens: 3000,
          avgOutputTokens: 500,
        },
        actor,
      );
      const rows = await auditOf('pricing_settings.updated');
      const last = rows[rows.length - 1]!;
      expect(last.after).toMatchObject({ usdBrl: 6, marginPct: 120 });
      expect(last.before).toBeDefined();
      expect((await admin.pricingSettings()).updatedBy).toBe('Ana');
    });
  });
});
