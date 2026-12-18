import { randomBytes, randomUUID } from 'node:crypto';
import type { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import {
  flattenFields,
  type FunctionAnswers,
  type FunctionTemplateContent,
} from '@gptmaker/contracts';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import { and, eq, isNull } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import Redis from 'ioredis';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../../src/config/env';
import { AgentFunctionService } from '../../src/modules/agent-functions/agent-function.service';
import { FunctionCatalog } from '../../src/modules/agent-functions/function-catalog.service';
import {
  FunctionTransferTargets,
  TRANSFER_TARGET_GONE_REASON,
} from '../../src/modules/agent-functions/function-transfer-targets';
import { FunctionPublisher } from '../../src/modules/agent-functions/function-publisher';
import { seedAgentFunctions } from '../../src/modules/agent-functions/function-seed';
import { FunctionTrainingPolicy } from '../../src/modules/agent-functions/function-training-policy';
import { AgentAccessPolicy } from '../../src/modules/agents/agent-access.policy';
import { AgentEvents } from '../../src/modules/agents/agent-events';
import { AgentRepository } from '../../src/modules/agents/agent.repository';
import { AgentService } from '../../src/modules/agents/agent.service';
import type { CrmAccessService } from '../../src/modules/crm-tools/crm-access.service';
import type { GptMakerClient } from '../../src/modules/gptmaker/gptmaker.client';
import { TenantAgentLimitService } from '../../src/modules/gptmaker/tenant-agent-limit.service';
import { IntentionService } from '../../src/modules/intentions/intention.service';
import { ModelCatalogService } from '../../src/modules/models/model-catalog.service';
import { PaymentsOutbox } from '../../src/modules/payments/payments-outbox';
import { TenantService } from '../../src/modules/tenancy/tenant.service';
import type { ObjectStorage, PutObjectInput } from '../../src/shared/storage/object-storage';
import { TrainingImageService } from '../../src/modules/training/training-image.service';
import { TrainingService } from '../../src/modules/training/training.service';
import { TrainingSyncService } from '../../src/modules/training/training-sync.service';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { DomainError } from '../../src/shared/http/api-exception.filter';
import { FakeGptMaker } from '../support/fake-gptmaker';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';
import { noopKnowledge } from '../support/knowledge-stub';

const {
  agent,
  agentFunctionConfig,
  agentFunctionTemplate,
  agentIntention,
  agentManagedResource,
  aiModel,
  tenant,
  training,
} = schema;

/** Storage em memória só para as imagens dos itens da base. */
class MemoryStorage {
  readonly objects = new Map<string, PutObjectInput>();
  newTrainingKey(tenantId: string, fileName: string) {
    return `trainings/${tenantId}/${randomUUID()}.${fileName.split('.').pop()}`;
  }
  async put(input: PutObjectInput) {
    this.objects.set(input.key, input);
  }
  async presignedUrl(key: string) {
    return `https://storage.test/${key}?X-Amz-Signature=abc`;
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
}
const memoryStorage = new MemoryStorage();
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(512, 1),
]);

const ITEM_A = '7f2c1b8e-2a4d-4c6e-9b1a-3d5f7e9a1c2b';
const ITEM_B = '1b9e4d2c-8f3a-4e5b-a6c7-d8e9f0a1b2c3';
const ITEM_C = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';

/** Respostas completas do SDR do seed (blocos comum, registro, dúvida e transferir). */
const sdrAnswers = (extra: FunctionAnswers = {}): FunctionAnswers => ({
  'empresa.nome': 'CRMThink',
  'empresa.descricao': 'Implantação de Bitrix24 para times comerciais.',
  'comum.tom': 'normal',
  'comum.emojis': 'nao',
  'registro.onde': 'conversa',
  'duvida.depois': 'transferir',
  'sdr.perfil_ideal': 'Empresas com time comercial',
  'sdr.perguntas': ['Quantos vendedores?', 'Usa CRM hoje?'],
  'sdr.criterio': '5 vendedores ou mais',
  'sdr.qualificado': 'transferir',
  'sdr.nao_qualificado': 'encerrar',
  'sdr.preco': 'nao',
  'sdr.cliente_atual': 'transferir',
  'base.produtos': [
    { itemKey: ITEM_A, values: { nome: 'Plano Pro', descricao: 'CRM completo' } },
    { itemKey: ITEM_B, values: { nome: 'Plano Start', descricao: 'Para começar' } },
  ],
  ...extra,
});

/** Função mínima com uma transferência ligada a uma escolha. */
const TRANSFER_DRAFT = {
  agentType: 'SUPPORT' as const,
  settings: {},
  profile: { jobName: '', jobDescription: '', jobSite: '' },
  blocks: [],
  crmAccess: false,
  fields: [
    {
      kind: 'CHOICE' as const,
      id: 'transf.orcamento',
      label: 'Pedido de orçamento',
      required: true,
      options: [
        { value: 'aqui', label: 'Atender aqui', snippet: 'Atenda o orçamento.' },
        {
          value: 'agente',
          label: 'Passar para outro agente',
          snippet: 'Orçamentos vão para outro agente.',
          dependents: [
            { kind: 'AGENT' as const, id: 'transf.agente', label: 'Agente', required: true },
          ],
        },
      ],
    },
  ],
  behavior: 'Você é {{agente.nome}}. {{transf.orcamento}}',
  intentions: [],
  transfers: [
    {
      key: 'orcamento',
      when: { field: 'transf.orcamento', in: ['agente'] },
      agent: '{{transf.agente}}',
      instructions: 'Quando o cliente pedir orçamento.',
      returnOnFinish: true,
    },
  ],
};

// Publicação da função do agente (spec agent-function-configuration; tarefas 5.1 a 5.5).
describe('publicação da função do agente', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let pool: Pool;
  let redis: Redis;
  let db: NodePgDatabase<typeof schema>;
  const fake = new FakeGptMaker();
  let catalog: FunctionCatalog;
  let functions: AgentFunctionService;
  let trainingService: TrainingService;
  let trainingSync: TrainingSyncService;
  let publisher: FunctionPublisher;
  let queued: Array<{ agentId: string }>;
  let owner: { tenantId: string };
  let maxTrainings: number;
  let crmCalls: Array<[string, string]>;
  let crmFailure: Error | null;
  let events: AgentEvents;

  async function rejection(promise: Promise<unknown>): Promise<DomainError> {
    const error = await promise.then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(DomainError);
    return error as DomainError;
  }

  const configOf = async (agentId: string) =>
    (
      await db.select().from(agentFunctionConfig).where(eq(agentFunctionConfig.agentId, agentId))
    )[0]!;
  const liveTrainings = (agentId: string) =>
    db
      .select()
      .from(training)
      .where(and(eq(training.agentId, agentId), isNull(training.deletedAt)));
  const resources = (agentId: string) =>
    db.select().from(agentManagedResource).where(eq(agentManagedResource.agentId, agentId));

  async function createAgent(answers = sdrAnswers()) {
    const view = await functions.create(owner, { name: 'Ana', functionCode: 'SDR', answers });
    expect(await publisher.run(view.id)).toBe('DONE');
    fake.calls = [];
    queued = [];
    return view;
  }

  beforeAll(async () => {
    [postgres, redisContainer] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).start(),
      new RedisContainer('redis:7-alpine').start(),
    ]);
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    redis = new Redis(redisContainer.getConnectionUrl());

    const client = fake as unknown as GptMakerClient;
    const env = {
      API_PUBLIC_URL: 'https://api.test',
      TENANT_AGENT_LIMIT: 5,
      get TRAINING_DEFAULT_MAX_TRAININGS() {
        return maxTrainings;
      },
      TRAINING_DEFAULT_MAX_STORAGE_MB: 50,
    } as Env;
    const repository = new AgentRepository(db);
    events = new AgentEvents();
    const agents = new AgentService(
      repository,
      new TenantAgentLimitService(db, env),
      new ModelCatalogService(db, client),
      client,
      new PaymentsOutbox(db),
      new AgentAccessPolicy(db),
      events,
      db,
      redis,
      env,
    );
    const trainings = new TrainingService(
      repository,
      client,
      memoryStorage as unknown as ObjectStorage,
      new TrainingImageService(memoryStorage as unknown as ObjectStorage, db, redis, env),
      db,
      redis,
      env,
      noopKnowledge,
    );
    const intentions = new IntentionService(repository, client, events, db, redis, env);
    trainingService = trainings;
    trainingSync = new TrainingSyncService(
      client,
      undefined as unknown as ObjectStorage,
      db,
      redis,
    );
    new FunctionTrainingPolicy(trainings, trainingSync, db).onModuleInit();
    new FunctionTransferTargets(events, db).onModuleInit();
    catalog = new FunctionCatalog(db);
    publisher = new FunctionPublisher(
      catalog,
      agents,
      repository,
      trainings,
      intentions,
      {
        ensureEnabled: async (tenantId: string, agentId: string) => {
          crmCalls.push([tenantId, agentId]);
          if (crmFailure) throw crmFailure;
        },
      } as unknown as CrmAccessService,
      client,
      db,
      redis,
    );
    const amqp = {
      publish: async (_exchange: string, _key: string, message: { agentId: string }) => {
        queued.push(message);
        return true;
      },
    } as unknown as AmqpConnection;
    functions = new AgentFunctionService(
      catalog,
      agents,
      repository,
      trainings,
      new TenantService(db),
      amqp,
      db,
    );
    await db.insert(aiModel).values({
      code: 'GPT_5_MINI',
      displayName: 'GPT-5 Mini',
      creditsPerResponse: 1,
      isDefault: true,
    });
    await seedAgentFunctions(db, catalog);
  });

  beforeEach(async () => {
    fake.reset();
    memoryStorage.objects.clear();
    queued = [];
    maxTrainings = 20;
    crmCalls = [];
    crmFailure = null;
    const code = randomBytes(3).toString('hex');
    const [row] = await db
      .insert(tenant)
      .values({ installationId: code, memberId: code, domain: `${code}.b24.com`, tenantCode: code })
      .returning();
    owner = { tenantId: row!.id };
  });

  afterAll(async () => {
    redis?.disconnect();
    await pool?.end();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  describe('imagem nos itens da base e texto manual', () => {
    const answersWith = (
      imageId?: string,
      extraItems: Array<{ itemKey: string; values: Record<string, string> }> = [],
    ) =>
      sdrAnswers({
        'base.produtos': [
          {
            itemKey: ITEM_A,
            values: { nome: 'Plano Pro', descricao: 'CRM completo' },
            ...(imageId ? { imageId } : {}),
          },
          { itemKey: ITEM_B, values: { nome: 'Plano Start', descricao: 'Para começar' } },
          ...extraItems,
        ],
      });
    const rowOf = async (agentId: string, key: string) => {
      const [resource] = (await resources(agentId)).filter((item) => item.key === key);
      return (await liveTrainings(agentId)).find((row) => row.id === resource!.trainingId)!;
    };
    const upload = (agentId: string) =>
      trainingService.uploadImage(owner.tenantId, agentId, {
        originalname: 'preco.png',
        buffer: PNG,
      });
    const fakeImageOf = (trainingId: string | null) =>
      [...fake.trainings.values()].find((item) => item.id === trainingId)?.image;

    it('item com imagem: o treinamento sai com texto e imagem', async () => {
      const view = await createAgent();
      const image = await upload(view.id);
      const answers = answersWith(image.id);

      const preview = await functions.preview(owner.tenantId, view.id, { answers });
      expect(preview.plan.trainings.update.map((item) => item.key)).toEqual([
        `base.produtos:${ITEM_A}`,
      ]);
      await functions.publish(owner.tenantId, view.id, { answers });
      expect(await publisher.run(view.id)).toBe('DONE');

      const row = await rowOf(view.id, `base.produtos:${ITEM_A}`);
      expect(row.imageId).toBe(image.id);
      expect(fakeImageOf(row.gptmakerTrainingId)).toContain('/public/training-images/');
      expect(fake.count('training.update')).toBe(1);
    });

    it('só a imagem mudou: atualiza só aquele treinamento; remover a imagem a tira do GPTMaker', async () => {
      const view = await createAgent();
      const first = await upload(view.id);
      await functions.publish(owner.tenantId, view.id, { answers: answersWith(first.id) });
      expect(await publisher.run(view.id)).toBe('DONE');
      fake.calls = [];

      const second = await upload(view.id);
      await functions.publish(owner.tenantId, view.id, { answers: answersWith(second.id) });
      expect(await publisher.run(view.id)).toBe('DONE');
      expect(fake.count('training.update')).toBe(1);
      expect(fake.count('training.create')).toBe(0);
      const swapped = await rowOf(view.id, `base.produtos:${ITEM_A}`);
      expect(swapped.imageId).toBe(second.id);
      expect(memoryStorage.objects.size).toBe(1);

      await functions.publish(owner.tenantId, view.id, { answers: answersWith() });
      expect(await publisher.run(view.id)).toBe('DONE');
      const removed = await rowOf(view.id, `base.produtos:${ITEM_A}`);
      expect(removed.imageId).toBeNull();
      expect(fakeImageOf(removed.gptmakerTrainingId)).toBeNull();
      expect(memoryStorage.objects.size).toBe(0);
    });

    it('item removido: treinamento e imagem saem', async () => {
      const view = await createAgent();
      const image = await upload(view.id);
      await functions.publish(owner.tenantId, view.id, { answers: answersWith(image.id) });
      expect(await publisher.run(view.id)).toBe('DONE');
      expect(memoryStorage.objects.size).toBe(1);

      const withoutA = sdrAnswers({
        'base.produtos': [
          { itemKey: ITEM_B, values: { nome: 'Plano Start', descricao: 'Para começar' } },
        ],
      });
      await functions.publish(owner.tenantId, view.id, { answers: withoutA });
      expect(await publisher.run(view.id)).toBe('DONE');
      expect(memoryStorage.objects.size).toBe(0);
      expect((await liveTrainings(view.id)).map((row) => row.content)).toHaveLength(1);
    });

    it('texto manual convive com a base: a publicação não o adota, altera nem remove', async () => {
      const view = await createAgent();
      const manual = await trainingService.create(owner.tenantId, view.id, {
        type: 'TEXT',
        text: 'Produto ou serviço: Plano Max\nPara grandes times',
      });
      expect(manual).toMatchObject({ managed: false });
      const before = (await liveTrainings(view.id)).length;
      fake.calls = [];

      // Item novo cujo texto é igual ao do manual: cria um treinamento próprio, sem adotar o manual.
      const itemC = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';
      const answers = answersWith(undefined, [
        { itemKey: itemC, values: { nome: 'Plano Max', descricao: 'Para grandes times' } },
      ]);
      await functions.publish(owner.tenantId, view.id, { answers });
      expect(await publisher.run(view.id)).toBe('DONE');

      expect(fake.count('training.create')).toBe(1);
      expect(fake.count('training.update')).toBe(0);
      expect(fake.count('training.delete')).toBe(0);
      expect((await liveTrainings(view.id)).length).toBe(before + 1);
      const stillManual = (await liveTrainings(view.id)).find((row) => row.id === manual.id)!;
      expect(stillManual.managed).toBe(false);
      expect((await resources(view.id)).map((item) => item.trainingId)).not.toContain(manual.id);

      // E editar ou remover o da função pela tela de treinamentos segue recusado.
      const managed = await rowOf(view.id, `base.produtos:${ITEM_A}`);
      expect(
        (
          await rejection(
            trainingService.updateText(owner.tenantId, view.id, managed.id, { text: 'x' }),
          )
        ).code,
      ).toBe('TRAINING_MANAGED_BY_FUNCTION');
    });
  });

  describe('criação', () => {
    it('cria o agente compilado e a publicação aplica base e intenções', async () => {
      const view = await functions.create(owner, {
        name: 'Ana',
        functionCode: 'SDR',
        answers: sdrAnswers(),
      });

      expect(view).toMatchObject({ name: 'Ana', type: 'SALE', communicationType: 'NORMAL' });
      expect(view.behavior).toContain('Você é Ana, da CRMThink.');
      expect(view.settings).toMatchObject({
        enabledHumanTransfer: true,
        limitSubjects: true,
        enabledEmoji: false,
      });
      const remote = [...fake.agents.values()][0]!;
      expect(remote.settings).toMatchObject({
        enabledEmoji: false,
        limitSubjects: true,
        prefferModel: 'GPT_5_MINI',
      });
      expect(queued).toEqual([{ agentId: view.id, tenantId: owner.tenantId }]);
      expect(await configOf(view.id)).toMatchObject({
        publicationStatus: 'PENDING',
        versionId: null,
      });

      expect(await publisher.run(view.id)).toBe('DONE');

      const config = await configOf(view.id);
      expect(config).toMatchObject({
        publicationStatus: 'IDLE',
        publicationTarget: null,
        mode: 'SIMPLE',
      });
      expect(config.versionId).not.toBeNull();
      const rows = await liveTrainings(view.id);
      expect(rows.map((row) => [row.content, row.managed])).toEqual([
        ['Produto ou serviço: Plano Pro\nCRM completo', true],
        ['Produto ou serviço: Plano Start\nPara começar', true],
      ]);
      expect(rows.every((row) => row.gptmakerTrainingId)).toBe(true);
      const intentions = await db
        .select({ name: agentIntention.name, managed: agentIntention.managed })
        .from(agentIntention)
        .where(eq(agentIntention.agentId, view.id));
      expect(intentions.map((row) => row.name).sort()).toEqual([
        'Registrar dúvida',
        'Registrar qualificação',
        'Transferir para atendente',
      ]);
      expect(intentions.every((row) => row.managed)).toBe(true);
      expect((await resources(view.id)).map((row) => row.key).sort()).toEqual([
        ...[`base.produtos:${ITEM_A}`, `base.produtos:${ITEM_B}`].sort(),
        'qualificacao',
        'registrar_duvida',
        'transferir_atendente',
      ]);
      // O perfil já foi na criação: a publicação não reenvia comportamento.
      expect(fake.count('agent.update')).toBe(0);
    });

    it('agente do GPTMaker sem espelho: a publicação falha com AGENT_WITHOUT_GPTMAKER e não cria nada', async () => {
      const view = await functions.create(owner, {
        name: 'Ana',
        functionCode: 'SDR',
        answers: sdrAnswers(),
      });
      // Modelo do GPTMaker sem espelho é estado inconsistente: falha antes de qualquer etapa.
      await db
        .update(schema.agent)
        .set({ gptmakerAgentId: null })
        .where(eq(schema.agent.id, view.id));
      fake.calls = [];

      expect(await publisher.run(view.id)).toBe('FAILED');

      expect((await configOf(view.id)).publicationError).toContain('AGENT_WITHOUT_GPTMAKER');
      expect(fake.calls).toEqual([]);
      expect(await liveTrainings(view.id)).toEqual([]);
    });

    it('respostas inválidas: recusa sem criar agente', async () => {
      const error = await rejection(
        functions.create(owner, {
          name: 'Ana',
          functionCode: 'SDR',
          answers: sdrAnswers({ 'sdr.perguntas': [] }),
        }),
      );
      expect(error.code).toBe('FUNCTION_ANSWERS_INVALID');
      expect(error.details).toEqual({
        issues: [{ field: 'sdr.perguntas', message: 'campo obrigatório' }],
      });
      expect(fake.count('agent.create')).toBe(0);
    });

    it('função sem versão publicada: recusa sem chamar o GPTMaker', async () => {
      const error = await rejection(
        functions.create(owner, { name: 'Ana', functionCode: 'INEXISTENTE', answers: {} }),
      );
      expect(error.code).toBe('FUNCTION_NOT_AVAILABLE');
      expect(fake.calls).toEqual([]);
    });

    it('limite do plano: recusa antes de criar', async () => {
      maxTrainings = 1;
      const error = await rejection(
        functions.create(owner, { name: 'Ana', functionCode: 'SDR', answers: sdrAnswers() }),
      );
      expect(error.code).toBe('PLAN_TRAINING_LIMIT');
      expect(fake.count('agent.create')).toBe(0);
    });
  });

  describe('marcador [preencher: …] (agent-knowledge-gaps)', () => {
    const withMarker = () =>
      sdrAnswers({
        'base.produtos': [
          {
            itemKey: ITEM_A,
            values: { nome: 'Plano Pro', descricao: 'Custa [preencher: valor do plano]' },
          },
        ],
      });
    const issueOf = (error: DomainError) =>
      (error.details as { issues: Array<{ field: string; message: string }> }).issues;

    it('criar o agente é recusado, apontando campo, item e subcampo', async () => {
      const error = await rejection(
        functions.create(owner, { name: 'Ana', functionCode: 'SDR', answers: withMarker() }),
      );
      expect(error.code).toBe('FUNCTION_ANSWERS_INVALID');
      expect(issueOf(error)).toEqual([
        {
          field: 'base.produtos[0].descricao',
          message: 'ainda tem um trecho [preencher: …] sem preencher',
        },
      ]);
      expect(fake.count('agent.create')).toBe(0);
    });

    it('o rascunho aceita o marcador; publicar é recusado e o agente não muda', async () => {
      const view = await createAgent();
      await functions.saveDraft(owner.tenantId, view.id, { answers: withMarker() });
      expect((await configOf(view.id)).draftAnswers).toMatchObject({
        'base.produtos': [expect.objectContaining({ itemKey: ITEM_A })],
      });

      const error = await rejection(
        functions.publish(owner.tenantId, view.id, { answers: withMarker() }),
      );
      expect(error.code).toBe('FUNCTION_ANSWERS_INVALID');
      expect(issueOf(error)[0]!.field).toBe('base.produtos[0].descricao');
      expect(fake.calls).toEqual([]);
    });

    it('com o marcador preenchido a publicação segue', async () => {
      const view = await createAgent();
      const filled = sdrAnswers({
        'base.produtos': [
          { itemKey: ITEM_A, values: { nome: 'Plano Pro', descricao: 'Custa R$ 99 por mês' } },
        ],
      });
      expect(await functions.publish(owner.tenantId, view.id, { answers: filled })).toEqual({
        status: 'PENDING',
      });
    });
  });

  describe('republicação', () => {
    it('rascunho não muda o agente publicado', async () => {
      const view = await createAgent();
      await functions.saveDraft(owner.tenantId, view.id, { answers: { 'sdr.preco': 'base' } });
      expect((await configOf(view.id)).draftAnswers).toEqual({ 'sdr.preco': 'base' });
      expect(fake.calls).toEqual([]);
      const error = await rejection(
        functions.saveDraft(owner.tenantId, view.id, {
          answers: { 'sdr.perguntas': ['a', 'b', 'c', 'd', 'e', 'f'] },
        }),
      );
      expect(error.code).toBe('FUNCTION_ANSWERS_INVALID');
    });

    it('item editado atualiza só o seu treinamento', async () => {
      const view = await createAgent();
      const answers = sdrAnswers({
        'base.produtos': [
          { itemKey: ITEM_A, values: { nome: 'Plano Pro', descricao: 'CRM completo com IA' } },
          { itemKey: ITEM_B, values: { nome: 'Plano Start', descricao: 'Para começar' } },
        ],
      });

      const preview = await functions.preview(owner.tenantId, view.id, { answers });
      expect(preview.plan.trainings.update.map((item) => item.key)).toEqual([
        `base.produtos:${ITEM_A}`,
      ]);
      expect(preview.plan.behavior.changed).toBe(false);

      expect(await functions.publish(owner.tenantId, view.id, { answers })).toEqual({
        status: 'PENDING',
      });
      expect(await publisher.run(view.id)).toBe('DONE');
      expect(fake.count('training.update')).toBe(1);
      expect(fake.count('training.create')).toBe(0);
      expect(fake.count('agent.update')).toBe(0);
      expect((await liveTrainings(view.id)).map((row) => row.content)).toContain(
        'Produto ou serviço: Plano Pro\nCRM completo com IA',
      );
    });

    it('nada mudou: não chama o GPTMaker nem enfileira', async () => {
      const view = await createAgent();
      expect(await functions.publish(owner.tenantId, view.id, {})).toEqual({ status: 'NOTHING' });
      expect(queued).toEqual([]);
      expect(fake.calls).toEqual([]);
    });

    it('escolha diferente muda comportamento, tom e intenção', async () => {
      const view = await createAgent();
      const answers = sdrAnswers({ 'comum.tom': 'formal', 'sdr.qualificado': 'registrar' });
      await functions.publish(owner.tenantId, view.id, { answers });
      expect(await publisher.run(view.id)).toBe('DONE');

      expect(fake.count('agent.update')).toBe(1);
      expect(fake.count('intention.update')).toBe(1);
      const [row] = await db.select().from(agent).where(eq(agent.id, view.id));
      expect(row).toMatchObject({ communicationType: 'FORMAL' });
      expect(row!.behavior).toContain('um consultor vai entrar em contato em breve');
    });

    it('falha parcial: repetir não duplica os treinamentos', async () => {
      const view = await createAgent();
      const answers = sdrAnswers({
        'base.produtos': [
          { itemKey: ITEM_A, values: { nome: 'Plano Pro', descricao: 'CRM completo' } },
          { itemKey: ITEM_B, values: { nome: 'Plano Start', descricao: 'Para começar' } },
          { itemKey: ITEM_C, values: { nome: 'Plano Max', descricao: 'Tudo incluso' } },
        ],
        'base.faq': [
          {
            itemKey: randomUUID(),
            values: { pergunta: 'Tem teste grátis?', resposta: 'Sim, 7 dias.' },
          },
        ],
      });
      fake.failOn('training.create', { skip: 1 });
      await functions.publish(owner.tenantId, view.id, { answers });
      expect(await publisher.run(view.id)).toBe('FAILED');
      const failed = await configOf(view.id);
      expect(failed.publicationStatus).toBe('FAILED');
      expect(failed.publicationError).toContain('GPTMAKER_UNAVAILABLE');
      expect(await liveTrainings(view.id)).toHaveLength(3);

      await functions.retry(owner.tenantId, view.id);
      expect(await publisher.run(view.id)).toBe('DONE');
      expect(await liveTrainings(view.id)).toHaveLength(4);
      expect(
        [...fake.trainings.values()].filter((item) => item.text?.includes('Plano Max')),
      ).toHaveLength(1);
      expect((await configOf(view.id)).publicationStatus).toBe('IDLE');
    });

    it('treinamento gerado que some do GPTMaker: marca para republicar e a publicação recria', async () => {
      const view = await createAgent();
      const [row] = await db.select().from(agent).where(eq(agent.id, view.id));
      const [gone] = await liveTrainings(view.id);
      fake.trainings.delete(gone!.gptmakerTrainingId!);
      await db
        .update(training)
        .set({ createdAt: new Date(Date.now() - 24 * 3600_000) })
        .where(eq(training.id, gone!.id));
      const owner2 = {
        id: view.id,
        tenantId: owner.tenantId,
        gptmakerAgentId: row!.gptmakerAgentId!,
      };
      // A ausência só é confirmada na segunda passada.
      await trainingSync.syncAgent(owner2);
      await trainingSync.syncAgent(owner2);

      const marked = await functions.view(owner.tenantId, view.id);
      expect(marked.needsRepublishReason).toContain('sumiu do GPTMaker');
      expect((await resources(view.id)).map((r) => r.trainingId)).not.toContain(gone!.id);

      fake.calls = [];
      expect(await functions.publish(owner.tenantId, view.id, {})).toEqual({ status: 'PENDING' });
      expect(await publisher.run(view.id)).toBe('DONE');
      expect(fake.count('training.create')).toBe(1);
      expect(await liveTrainings(view.id)).toHaveLength(2);
      expect((await functions.view(owner.tenantId, view.id)).needsRepublishReason).toBeNull();
    });

    it('publicação em andamento: recusa outra', async () => {
      const view = await createAgent();
      await functions.publish(owner.tenantId, view.id, {
        answers: sdrAnswers({ 'sdr.preco': 'base' }),
      });
      const error = await rejection(functions.publish(owner.tenantId, view.id, {}));
      expect(error.code).toBe('FUNCTION_PUBLICATION_PENDING');
    });

    it('limite do plano na republicação', async () => {
      const view = await createAgent();
      maxTrainings = 2;
      const error = await rejection(
        functions.publish(owner.tenantId, view.id, {
          answers: sdrAnswers({
            'base.faq': [{ itemKey: randomUUID(), values: { pergunta: 'P?', resposta: 'R.' } }],
          }),
        }),
      );
      expect(error.code).toBe('PLAN_TRAINING_LIMIT');
    });
  });

  describe('versões do template', () => {
    it('versão nova não muda o agente; republicar usa a mais recente e pede campo novo', async () => {
      const view = await createAgent();
      const before = await functions.view(owner.tenantId, view.id);
      expect(before).toMatchObject({ version: 1, latestVersion: 1 });

      // Versão 2: texto novo e um campo obrigatório novo.
      const [template] = await db
        .select()
        .from(agentFunctionTemplate)
        .where(eq(agentFunctionTemplate.code, 'SDR'));
      const draft = template!.draft;
      await catalog.saveTemplateDraft('SDR', {
        draft: {
          ...draft,
          // O SDR está no limite do orçamento: o campo novo pede espaço de outro.
          fields: [
            ...draft.fields.map((field) =>
              field.id === 'sdr.perfil_ideal' && field.kind === 'TEXT'
                ? { ...field, maxLength: 120 }
                : field,
            ),
            {
              kind: 'TEXT',
              id: 'sdr.horario',
              label: 'Horário',
              required: true,
              maxLength: 60,
              multiline: false,
            },
          ],
          behavior: draft.behavior.replace('PREÇO', 'HORÁRIO\n{{sdr.horario}}\n\nPREÇO'),
        },
      });
      await catalog.publishTemplate('SDR', null);

      const after = await functions.view(owner.tenantId, view.id);
      expect(after).toMatchObject({ version: 1, latestVersion: 2 });
      expect(fake.calls).toEqual([]);

      const preview = await functions.preview(owner.tenantId, view.id, {});
      expect(preview.issues).toEqual([{ field: 'sdr.horario', message: 'campo obrigatório' }]);
      expect(preview.version).toEqual({ from: 1, to: 2 });
      const error = await rejection(functions.publish(owner.tenantId, view.id, {}));
      expect(error.code).toBe('FUNCTION_ANSWERS_INVALID');

      await functions.publish(owner.tenantId, view.id, {
        answers: sdrAnswers({ 'sdr.horario': 'Seg a sex, 9h às 18h' }),
      });
      expect(await publisher.run(view.id)).toBe('DONE');
      expect(await functions.view(owner.tenantId, view.id)).toMatchObject({
        version: 2,
        latestVersion: 2,
      });
      const [row] = await db.select().from(agent).where(eq(agent.id, view.id));
      expect(row!.behavior).toContain('HORÁRIO\nSeg a sex, 9h às 18h');

      // Os testes seguintes criam agentes com a versão mais recente: volta ao conteúdo da 1.
      await catalog.restoreVersion('SDR', 1, null);
    });

    it('a prévia mostra pelo nome a intenção que a versão nova remove', async () => {
      const view = await createAgent();
      const [template] = await db
        .select()
        .from(agentFunctionTemplate)
        .where(eq(agentFunctionTemplate.code, 'SDR'));
      const draft = template!.draft;
      const removed = draft.intentions.find((intention) => intention.key === 'qualificacao')!;
      await catalog.saveTemplateDraft('SDR', {
        draft: {
          ...draft,
          intentions: draft.intentions.filter((intention) => intention.key !== 'qualificacao'),
        },
      });
      await catalog.publishTemplate('SDR', null);

      const preview = await functions.preview(owner.tenantId, view.id, {});
      expect(preview.plan.intentions.remove).toEqual(['qualificacao']);
      expect(preview.removedIntentions).toEqual({ qualificacao: removed.name });

      // O rascunho do SDR vem do teste anterior (restaurar não muda o rascunho): volta à 1.
      await catalog.restoreVersion('SDR', 1, null);
    });
  });

  describe('acesso ao CRM', () => {
    it('função que exige o CRM ativa o acesso na publicação; sem conectar, a publicação falha', async () => {
      const plain = await createAgent();
      expect(crmCalls).toEqual([]);

      const [template] = await db
        .select()
        .from(agentFunctionTemplate)
        .where(eq(agentFunctionTemplate.code, 'SDR'));
      await catalog.saveTemplateDraft('SDR', { draft: { ...template!.draft, crmAccess: true } });
      await catalog.publishTemplate('SDR', null);
      // O rascunho ainda tem o campo do teste de versões.
      const answers = sdrAnswers({ 'sdr.horario': 'Seg a sex' });

      const view = await functions.create(owner, { name: 'Ana', functionCode: 'SDR', answers });
      expect(await publisher.run(view.id)).toBe('DONE');
      expect(crmCalls).toEqual([[owner.tenantId, view.id]]);

      crmFailure = new DomainError('CRM_ACCESS_FAILED', 'Não foi possível ativar o acesso ao CRM');
      await functions.publish(owner.tenantId, plain.id, { answers });
      expect(await publisher.run(plain.id)).toBe('FAILED');
      expect((await configOf(plain.id)).publicationError).toContain('CRM_ACCESS_FAILED');

      await catalog.saveTemplateDraft('SDR', { draft: template!.draft });
      await catalog.restoreVersion('SDR', 1, null);
    });
  });

  describe('função inativa', () => {
    it('sai da criação, os agentes existentes seguem e não pode ser excluída', async () => {
      const view = await createAgent();
      await catalog.setActive('SDR', false);
      try {
        expect((await functions.listFunctions(owner.tenantId)).map((fn) => fn.code)).not.toContain(
          'SDR',
        );
        const refused = await rejection(
          functions.create(owner, { name: 'Bia', functionCode: 'SDR', answers: sdrAnswers() }),
        );
        expect(refused.code).toBe('FUNCTION_NOT_AVAILABLE');

        // O agente que já usa a função continua publicando.
        await functions.publish(owner.tenantId, view.id, {
          answers: sdrAnswers({ 'sdr.preco': 'base' }),
        });
        expect(await publisher.run(view.id)).toBe('DONE');

        const inUse = await rejection(catalog.remove('SDR'));
        expect(inUse.code).toBe('FUNCTION_IN_USE');
      } finally {
        await catalog.setActive('SDR', true);
      }
      expect((await functions.listFunctions(owner.tenantId)).map((fn) => fn.code)).toContain('SDR');
    });
  });

  describe('função restrita a portais', () => {
    it('só os portais da lista a escolhem; os agentes existentes seguem em qualquer portal', async () => {
      const view = await createAgent();
      const code = randomBytes(3).toString('hex');
      const [other] = await db
        .insert(tenant)
        .values({
          installationId: code,
          memberId: code,
          domain: `${code}.b24.com`,
          tenantCode: code,
        })
        .returning();
      const codes = async (tenantId: string) =>
        (await functions.listFunctions(tenantId)).map((fn) => fn.code);

      const restricted = await catalog.setTenants('SDR', { tenantIds: [other!.id] });
      try {
        expect(restricted.tenants).toEqual([{ id: other!.id, domain: other!.domain }]);
        expect(await codes(other!.id)).toContain('SDR');
        expect(await codes(owner.tenantId)).not.toContain('SDR');
        // As outras funções continuam para todos.
        expect(await codes(owner.tenantId)).toContain('SUPPORT');
        const refused = await rejection(
          functions.create(owner, { name: 'Bia', functionCode: 'SDR', answers: sdrAnswers() }),
        );
        expect(refused.code).toBe('FUNCTION_NOT_AVAILABLE');
        expect((await rejection(functions.functionForm(owner.tenantId, 'SDR'))).code).toBe(
          'FUNCTION_NOT_AVAILABLE',
        );

        // O agente deste portal, criado antes da restrição, continua publicando.
        await functions.publish(owner.tenantId, view.id, {
          answers: sdrAnswers({ 'sdr.preco': 'base' }),
        });
        expect(await publisher.run(view.id)).toBe('DONE');

        const unknown = await rejection(catalog.setTenants('SDR', { tenantIds: [randomUUID()] }));
        expect(unknown.code).toBe('TENANT_NOT_FOUND');
      } finally {
        await catalog.setTenants('SDR', { tenantIds: [] });
      }
      expect((await catalog.getTemplate('SDR')).tenants).toEqual([]);
      expect(await codes(owner.tenantId)).toContain('SDR');
    });
  });

  describe('transferência entre agentes (D17)', () => {
    beforeAll(async () => {
      await catalog.createTemplate({
        code: 'TRANSF',
        name: 'Com transferência',
        description: 'Teste da transferência entre agentes.',
        draft: TRANSFER_DRAFT,
      });
      await catalog.publishTemplate('TRANSF', null);
    });

    const gmOf = async (agentId: string) =>
      (await db.select().from(agent).where(eq(agent.id, agentId)))[0]!.gptmakerAgentId;

    async function createWithTransfer(answers: FunctionAnswers) {
      const view = await functions.create(owner, { name: 'Bia', functionCode: 'TRANSF', answers });
      return { view, outcome: await publisher.run(view.id) };
    }

    it('cria, atualiza e remove a regra no GPTMaker', async () => {
      const target = await createAgent();
      const other = await createAgent();
      const { view, outcome } = await createWithTransfer({
        'transf.orcamento': 'agente',
        'transf.agente': target.id,
      });
      expect(outcome).toBe('DONE');
      const source = await gmOf(view.id);
      expect([...fake.transferRules.values()]).toEqual([
        {
          id: expect.any(String),
          agentId: source,
          body: {
            type: 'AGENT',
            agentId: await gmOf(target.id),
            instructions: 'Quando o cliente pedir orçamento.',
            returnOnFinish: true,
          },
        },
      ]);
      expect((await resources(view.id)).filter((r) => r.kind === 'TRANSFER_RULE')).toHaveLength(1);

      fake.calls = [];
      await functions.publish(owner.tenantId, view.id, {
        answers: { 'transf.orcamento': 'agente', 'transf.agente': other.id },
      });
      expect(await publisher.run(view.id)).toBe('DONE');
      expect(fake.count('transferRule.update')).toBe(1);
      expect([...fake.transferRules.values()][0]!.body.agentId).toBe(await gmOf(other.id));

      await functions.publish(owner.tenantId, view.id, {
        answers: { 'transf.orcamento': 'aqui' },
      });
      expect(await publisher.run(view.id)).toBe('DONE');
      expect(fake.transferRules.size).toBe(0);
      expect((await resources(view.id)).filter((r) => r.kind === 'TRANSFER_RULE')).toEqual([]);
    });

    it('remover o agente de destino pede para republicar quem o usa', async () => {
      const target = await createAgent();
      const { view } = await createWithTransfer({
        'transf.orcamento': 'agente',
        'transf.agente': target.id,
      });
      await events.emit({ agentId: target.id, tenantId: owner.tenantId, kind: 'removed' });
      expect((await configOf(view.id)).needsRepublishReason).toBe(TRANSFER_TARGET_GONE_REASON);
      expect((await configOf(target.id)).needsRepublishReason).toBeNull();
    });

    it('criar com destino removido: recusa na hora, nomeando o campo', async () => {
      const target = await createAgent();
      await db.update(agent).set({ deletedAt: new Date() }).where(eq(agent.id, target.id));
      const error = await rejection(
        functions.create(owner, {
          name: 'Bia',
          functionCode: 'TRANSF',
          answers: { 'transf.orcamento': 'agente', 'transf.agente': target.id },
        }),
      );
      expect(error.code).toBe('FUNCTION_TRANSFER_AGENT_INVALID');
      expect(error.message).toBe('Escolha outro agente em "Agente"');
    });

    it('republicar depois que o destino foi removido: recusa na hora, mesmo sem outra mudança', async () => {
      const target = await createAgent();
      const { view } = await createWithTransfer({
        'transf.orcamento': 'agente',
        'transf.agente': target.id,
      });
      await db.update(agent).set({ deletedAt: new Date() }).where(eq(agent.id, target.id));
      const error = await rejection(functions.publish(owner.tenantId, view.id, {}));
      expect(error.code).toBe('FUNCTION_TRANSFER_AGENT_INVALID');
    });

    it('destino removido entre o pedido e o worker: falha sem aplicar nada no GPTMaker', async () => {
      const target = await createAgent();
      const { view } = await createWithTransfer({ 'transf.orcamento': 'aqui' });
      // Republicação que muda o comportamento e liga a transferência.
      await functions.publish(owner.tenantId, view.id, {
        answers: { 'transf.orcamento': 'agente', 'transf.agente': target.id },
      });
      await db.update(agent).set({ deletedAt: new Date() }).where(eq(agent.id, target.id));
      fake.calls = [];
      expect(await publisher.run(view.id)).toBe('FAILED');
      expect((await configOf(view.id)).publicationError).toContain(
        'FUNCTION_TRANSFER_AGENT_INVALID: Escolha outro agente em "Agente"',
      );
      expect(fake.calls).toEqual([]);
    });

    it('destino de outro portal é recusado', async () => {
      const target = await createAgent();
      const code = randomBytes(3).toString('hex');
      const [other] = await db
        .insert(tenant)
        .values({
          installationId: code,
          memberId: code,
          domain: `${code}.b24.com`,
          tenantCode: code,
        })
        .returning();
      await db.update(agent).set({ tenantId: other!.id }).where(eq(agent.id, target.id));
      const error = await rejection(
        functions.create(owner, {
          name: 'Bia',
          functionCode: 'TRANSF',
          answers: { 'transf.orcamento': 'agente', 'transf.agente': target.id },
        }),
      );
      expect(error.code).toBe('FUNCTION_TRANSFER_AGENT_INVALID');
      expect(fake.transferRules.size).toBe(0);
    });
  });

  describe('agente de motor interno (spec internal-engine)', () => {
    let internalModelId: string;

    beforeAll(async () => {
      // Função própria: este bloco não depende do template criado em outro bloco.
      await catalog.createTemplate({
        code: 'TRANSF_INT',
        name: 'Com transferência (motor interno)',
        description: 'Teste da transferência no agente de motor interno.',
        draft: TRANSFER_DRAFT,
      });
      await catalog.publishTemplate('TRANSF_INT', null);
      const [internal] = await db
        .insert(aiModel)
        .values({
          code: 'openai/interno-funcao',
          displayName: 'Interno',
          creditsPerResponse: 1,
          provider: 'openrouter',
          openrouterModelId: 'openai/interno-funcao',
          pricePromptUsd: '0.0000004',
          priceCompletionUsd: '0.0000016',
          priceSnapshotAt: new Date(),
        })
        .returning();
      internalModelId = internal!.id;
    });

    /** Cria pela função e passa o agente para o modelo interno, sem espelho, antes de publicar. */
    async function internalAgent(functionCode = 'SDR', answers: FunctionAnswers = sdrAnswers()) {
      const view = await functions.create(owner, { name: 'Ana', functionCode, answers });
      await db
        .update(agent)
        .set({ modelId: internalModelId, gptmakerAgentId: null })
        .where(eq(agent.id, view.id));
      fake.calls = [];
      return view;
    }
    const intentionRows = (agentId: string) =>
      db.select().from(agentIntention).where(eq(agentIntention.agentId, agentId));

    it('publica treinamentos e intenções no próprio sistema, sem chamar o GPTMaker', async () => {
      const view = await internalAgent();

      expect(await publisher.run(view.id)).toBe('DONE');

      expect(await configOf(view.id)).toMatchObject({
        publicationStatus: 'IDLE',
        publicationError: null,
      });
      const trainings = await liveTrainings(view.id);
      expect(trainings.length).toBeGreaterThan(0);
      expect(trainings.every((row) => row.managed && row.gptmakerTrainingId === null)).toBe(true);
      const intentions = await intentionRows(view.id);
      expect(intentions.length).toBeGreaterThan(0);
      expect(intentions.every((row) => row.gptmakerIntentionId === null)).toBe(true);
      expect(fake.calls).toEqual([]);
    });

    it('agente que trocou para modelo interno e mantém o espelho publica e republica as intenções só localmente', async () => {
      const view = await functions.create(owner, {
        name: 'Ana',
        functionCode: 'SDR',
        answers: sdrAnswers(),
      });
      // Troca de modelo mantém o `gptmakerAgentId` (espelho parado): critério é o modelo, não o id.
      await db.update(agent).set({ modelId: internalModelId }).where(eq(agent.id, view.id));
      fake.calls = [];

      expect(await publisher.run(view.id)).toBe('DONE');

      const created = await intentionRows(view.id);
      expect(created.length).toBeGreaterThan(0);
      expect(created.every((row) => row.gptmakerIntentionId === null)).toBe(true);
      expect(fake.count('intention.create')).toBe(0);

      // Republicar com intenção sem id remoto não pode cair em INTENTION_NOT_SYNCED.
      const config = await configOf(view.id);
      await db
        .update(agentFunctionConfig)
        .set({
          publicationStatus: 'PENDING',
          publicationTarget: {
            versionId: config.versionId!,
            answers: config.answers,
            mode: config.mode,
            additionalInstructions: null,
            takenOverBehavior: null,
          },
        })
        .where(eq(agentFunctionConfig.agentId, view.id));
      expect(await publisher.run(view.id)).toBe('DONE');
      expect(await configOf(view.id)).toMatchObject({
        publicationStatus: 'IDLE',
        publicationError: null,
      });
      expect(fake.count('intention.update')).toBe(0);
    });

    it('republicar sem mudança não aplica nem duplica nada', async () => {
      const view = await internalAgent();
      expect(await publisher.run(view.id)).toBe('DONE');
      const before = {
        trainings: (await liveTrainings(view.id)).length,
        intentions: (await intentionRows(view.id)).length,
      };

      expect(await functions.publish(owner.tenantId, view.id, {})).toEqual({ status: 'NOTHING' });

      expect((await liveTrainings(view.id)).length).toBe(before.trainings);
      expect((await intentionRows(view.id)).length).toBe(before.intentions);
    });

    it('item que sai da função é removido e o texto manual do cliente permanece', async () => {
      const view = await internalAgent();
      expect(await publisher.run(view.id)).toBe('DONE');
      const manual = await trainingService.create(owner.tenantId, view.id, {
        type: 'TEXT',
        text: 'Texto manual do cliente',
      });
      const before = (await liveTrainings(view.id)).length;

      const withoutA = sdrAnswers({
        'base.produtos': [
          { itemKey: ITEM_B, values: { nome: 'Plano Start', descricao: 'Para começar' } },
        ],
      });
      await functions.publish(owner.tenantId, view.id, { answers: withoutA });
      expect(await publisher.run(view.id)).toBe('DONE');

      const live = await liveTrainings(view.id);
      expect(live).toHaveLength(before - 1);
      expect(live.some((row) => row.id === manual.id)).toBe(true);
    });

    it('retomada: treinamento criado antes de registrar o recurso é adotado, não duplicado', async () => {
      const view = await internalAgent();
      expect(await publisher.run(view.id)).toBe('DONE');
      const before = (await liveTrainings(view.id)).length;
      // Simula a queda entre criar o treinamento e gravar o recurso.
      await db
        .delete(agentManagedResource)
        .where(
          and(eq(agentManagedResource.agentId, view.id), eq(agentManagedResource.kind, 'TRAINING')),
        );
      const config = await configOf(view.id);
      await db
        .update(agentFunctionConfig)
        .set({
          publicationStatus: 'PENDING',
          publicationTarget: {
            versionId: config.versionId!,
            answers: config.answers,
            mode: config.mode,
            additionalInstructions: null,
            takenOverBehavior: null,
          },
        })
        .where(eq(agentFunctionConfig.agentId, view.id));

      expect(await publisher.run(view.id)).toBe('DONE');

      expect(await liveTrainings(view.id)).toHaveLength(before);
      const linked = (await resources(view.id)).filter((item) => item.kind === 'TRAINING');
      expect(linked).toHaveLength(before);
    });

    it('transferência para outro agente é ignorada com aviso e a publicação conclui', async () => {
      const target = await createAgent();
      const view = await internalAgent('TRANSF_INT', {
        'transf.orcamento': 'agente',
        'transf.agente': target.id,
      });

      const preview = await functions.preview(owner.tenantId, view.id, {});
      expect(preview.unsupported).toEqual([{ kind: 'TRANSFER', key: 'orcamento' }]);

      expect(await publisher.run(view.id)).toBe('DONE');

      expect(fake.transferRules.size).toBe(0);
      expect(fake.count('transferRule.create')).toBe(0);
      expect((await resources(view.id)).filter((item) => item.kind === 'TRANSFER_RULE')).toEqual(
        [],
      );
      expect((await configOf(view.id)).publicationStatus).toBe('IDLE');
      expect((await functions.view(owner.tenantId, view.id)).unsupported).toEqual([
        { kind: 'TRANSFER', key: 'orcamento' },
      ]);
    });

    it('sem site nem vídeo para remover ao sair do modo avançado', async () => {
      const view = await internalAgent();
      expect(await publisher.run(view.id)).toBe('DONE');

      const preview = await functions.preview(owner.tenantId, view.id, { mode: 'SIMPLE' });

      expect(preview.mediaToRemove).toEqual([]);
    });

    it('publicação que já tinha falhado por AGENT_WITHOUT_GPTMAKER conclui ao tentar de novo', async () => {
      const view = await internalAgent();
      // Estado deixado pela versão anterior: alvo gravado e falha por falta do espelho.
      await db
        .update(agentFunctionConfig)
        .set({
          publicationStatus: 'FAILED',
          publicationError: 'AGENT_WITHOUT_GPTMAKER: Este agente usa o motor interno',
        })
        .where(eq(agentFunctionConfig.agentId, view.id));

      await functions.retry(owner.tenantId, view.id);
      expect(await publisher.run(view.id)).toBe('DONE');

      expect(await configOf(view.id)).toMatchObject({
        publicationStatus: 'IDLE',
        publicationError: null,
      });
      expect((await liveTrainings(view.id)).length).toBeGreaterThan(0);
    });

    it('agente interno de outro tenant responde 404 na prévia, na publicação e na view', async () => {
      const view = await internalAgent();
      const code = randomBytes(3).toString('hex');
      const [other] = await db
        .insert(tenant)
        .values({
          installationId: code,
          memberId: code,
          domain: `${code}.b24.com`,
          tenantCode: code,
        })
        .returning();

      for (const call of [
        () => functions.preview(other!.id, view.id, {}),
        () => functions.publish(other!.id, view.id, {}),
        () => functions.view(other!.id, view.id),
      ]) {
        expect((await rejection(call())).getStatus()).toBe(404);
      }
    });

    it('destino de transferência de outro tenant é recusado também no agente interno', async () => {
      const code = randomBytes(3).toString('hex');
      const [other] = await db
        .insert(tenant)
        .values({
          installationId: code,
          memberId: code,
          domain: `${code}.b24.com`,
          tenantCode: code,
        })
        .returning();
      const foreign = await functions.create(
        { tenantId: other!.id },
        { name: 'Alheio', functionCode: 'SDR', answers: sdrAnswers() },
      );

      const error = await rejection(
        functions.create(owner, {
          name: 'Bia',
          functionCode: 'TRANSF_INT',
          modelId: internalModelId,
          answers: { 'transf.orcamento': 'agente', 'transf.agente': foreign.id },
        }),
      );

      expect(error.code).toBe('FUNCTION_TRANSFER_AGENT_INVALID');
    });

    it('agente do GPTMaker não tem itens ignorados', async () => {
      const view = await createAgent();

      const preview = await functions.preview(owner.tenantId, view.id, {});

      expect(preview.unsupported).toEqual([]);
      expect((await functions.view(owner.tenantId, view.id)).unsupported).toEqual([]);
    });
  });

  describe('modo avançado', () => {
    const site = { type: 'WEBSITE' as const, url: 'https://loja.com.br/faq' };

    it('ligar libera instruções adicionais e site; desligar remove os dois', async () => {
      const view = await createAgent();
      expect((await rejection(trainingService.create(owner.tenantId, view.id, site))).code).toBe(
        'TRAINING_ADVANCED_ONLY',
      );

      await functions.publish(owner.tenantId, view.id, {
        mode: 'ADVANCED',
        additionalInstructions: 'Sempre ofereça o e-book gratuito.',
      });
      expect(await publisher.run(view.id)).toBe('DONE');
      expect(await configOf(view.id)).toMatchObject({ mode: 'ADVANCED' });
      const [advanced] = await db.select().from(agent).where(eq(agent.id, view.id));
      expect(advanced!.behavior).toMatch(/Sempre ofereça o e-book gratuito.$/);
      // Texto manual é liberado ao lado dos itens da função (spec agent-training-image).
      const manual = await trainingService.create(owner.tenantId, view.id, {
        type: 'TEXT',
        text: 'Texto manual do cliente',
      });
      expect(manual).toMatchObject({ type: 'TEXT', managed: false });
      await trainingService.remove(owner.tenantId, view.id, manual.id);
      const created = await trainingService.create(owner.tenantId, view.id, site);
      expect(created).toMatchObject({ type: 'WEBSITE', managed: false });

      const preview = await functions.preview(owner.tenantId, view.id, { mode: 'SIMPLE' });
      expect(preview.mediaToRemove).toEqual([
        { id: created.id, type: 'WEBSITE', url: 'https://loja.com.br/faq' },
      ]);
      await functions.publish(owner.tenantId, view.id, { mode: 'SIMPLE' });
      expect(await publisher.run(view.id)).toBe('DONE');
      expect((await liveTrainings(view.id)).map((row) => row.type)).toEqual(['TEXT', 'TEXT']);
      const [simple] = await db.select().from(agent).where(eq(agent.id, view.id));
      expect(simple!.behavior).not.toContain('e-book');
    });

    it('instruções adicionais acima do limite: recusa', async () => {
      const view = await createAgent();
      const error = await rejection(
        functions.publish(owner.tenantId, view.id, {
          mode: 'ADVANCED',
          additionalInstructions: 'x'.repeat(401),
        }),
      );
      expect(error.code).toBe('FUNCTION_COMPILE_FAILED');
    });
  });

  describe('assumir controle', () => {
    it('só parceiro assume', async () => {
      const view = await createAgent();
      expect((await functions.view(owner.tenantId, view.id)).canTakeOver).toBe(false);
      const error = await rejection(
        functions.publish(owner.tenantId, view.id, { mode: 'TAKEN_OVER' }),
      );
      expect(error.code).toBe('FUNCTION_TAKE_OVER_NOT_ALLOWED');
    });

    it('site e vídeo são do modo avançado: saem ao assumir o controle', async () => {
      await db.update(tenant).set({ isPartner: true }).where(eq(tenant.id, owner.tenantId));
      const view = await createAgent();
      await functions.publish(owner.tenantId, view.id, { mode: 'ADVANCED' });
      expect(await publisher.run(view.id)).toBe('DONE');
      const site = await trainingService.create(owner.tenantId, view.id, {
        type: 'WEBSITE',
        url: 'https://loja.com.br/faq',
      });

      const preview = await functions.preview(owner.tenantId, view.id, { mode: 'TAKEN_OVER' });
      expect(preview.mediaToRemove.map((media) => media.id)).toEqual([site.id]);
      await functions.publish(owner.tenantId, view.id, {
        mode: 'TAKEN_OVER',
        takenOverBehavior: 'Texto livre do parceiro.',
      });
      expect(await publisher.run(view.id)).toBe('DONE');
      expect((await liveTrainings(view.id)).map((row) => row.type)).toEqual(['TEXT', 'TEXT']);
      const refused = await rejection(
        trainingService.create(owner.tenantId, view.id, {
          type: 'VIDEO',
          url: 'https://youtu.be/x',
        }),
      );
      expect(refused.code).toBe('TRAINING_ADVANCED_ONLY');
    });

    it('parceiro edita livre, fica sem aviso de versão e volta ao formulário', async () => {
      await db.update(tenant).set({ isPartner: true }).where(eq(tenant.id, owner.tenantId));
      const view = await createAgent();

      // Sem texto novo, parte do comportamento publicado.
      const start = await functions.preview(owner.tenantId, view.id, { mode: 'TAKEN_OVER' });
      expect(start.compiled.behavior).toContain('Você é Ana, da CRMThink.');

      await functions.publish(owner.tenantId, view.id, {
        mode: 'TAKEN_OVER',
        takenOverBehavior: 'Texto livre do parceiro.',
      });
      expect(await publisher.run(view.id)).toBe('DONE');
      const [taken] = await db.select().from(agent).where(eq(agent.id, view.id));
      expect(taken!.behavior).toBe('Texto livre do parceiro.');

      // Versão nova do template (o rascunho ficou com o campo do teste de versões).
      await catalog.restoreVersion('SDR', 1, null);
      expect(await functions.view(owner.tenantId, view.id)).toMatchObject({
        mode: 'TAKEN_OVER',
        takenOverBehavior: 'Texto livre do parceiro.',
        updateAvailable: false,
      });

      const tooLong = await rejection(
        functions.publish(owner.tenantId, view.id, { takenOverBehavior: 'y'.repeat(3001) }),
      );
      expect(tooLong.code).toBe('FUNCTION_COMPILE_FAILED');

      await functions.publish(owner.tenantId, view.id, { mode: 'SIMPLE' });
      expect(await publisher.run(view.id)).toBe('DONE');
      const back = await functions.view(owner.tenantId, view.id);
      expect(back).toMatchObject({
        mode: 'SIMPLE',
        takenOverBehavior: null,
        updateAvailable: false,
      });
      expect(back.version).toBe(back.latestVersion);
      const [simple] = await db.select().from(agent).where(eq(agent.id, view.id));
      expect(simple!.behavior).toContain('Você é Ana, da CRMThink.');
    });
  });

  // Formulário no idioma da interface (spec function-template-i18n).
  describe('traduções do formulário', () => {
    const labelOf = (form: FunctionTemplateContent, id: string) =>
      flattenFields(form.fields).find((field) => field.id === id)?.label;

    it('devolve a lista e o formulário no idioma pedido, com volta ao português por texto', async () => {
      const [template] = await db
        .select()
        .from(agentFunctionTemplate)
        .where(eq(agentFunctionTemplate.code, 'SDR'));
      const draft = template!.draft;
      const original = flattenFields(draft.fields).find((f) => f.id === 'sdr.perfil_ideal')!.label;
      await catalog.saveTemplateDraft('SDR', {
        name: template!.name,
        draft: {
          ...draft,
          translations: {
            en: {
              name: 'Sales (SDR)',
              fields: { 'sdr.perfil_ideal': { label: 'Ideal customer profile' } },
            },
          },
        },
      });
      await catalog.publishTemplate('SDR', null);

      const listIn = async (locale: 'pt-BR' | 'en' | 'es') =>
        (await functions.listFunctions(owner.tenantId, locale)).find((fn) => fn.code === 'SDR')!;
      expect((await listIn('en')).name).toBe('Sales (SDR)');
      expect((await listIn('es')).name).toBe(template!.name);
      expect((await listIn('pt-BR')).name).toBe(template!.name);

      const en = await functions.functionForm(owner.tenantId, 'SDR', 'en');
      expect(en.name).toBe('Sales (SDR)');
      expect(labelOf(en.form, 'sdr.perfil_ideal')).toBe('Ideal customer profile');
      // campo do bloco `comum`: a tradução do bloco entra junto com a do template
      expect(labelOf(en.form, 'empresa.nome')).toBe('Company name');
      expect(
        labelOf(
          (await functions.functionForm(owner.tenantId, 'SDR', 'es')).form,
          'sdr.perfil_ideal',
        ),
      ).toBe(original);
      // a resposta nunca carrega as traduções
      expect('translations' in en.form).toBe(false);
    });

    it('a configuração do agente também vem no idioma, com as mesmas respostas', async () => {
      const view = await createAgent();
      const pt = await functions.view(owner.tenantId, view.id, 'pt-BR');
      const en = await functions.view(owner.tenantId, view.id, 'en');
      expect(labelOf(en.form, 'sdr.perfil_ideal')).toBe('Ideal customer profile');
      expect(labelOf(pt.form, 'sdr.perfil_ideal')).not.toBe('Ideal customer profile');
      expect(en.function.name).toBe('Sales (SDR)');
      // as respostas guardadas são as mesmas, qualquer que seja o idioma
      expect(en.answers).toEqual(pt.answers);
    });

    it('bloco com tradução de campo inexistente não salva nem publica', async () => {
      const block = await catalog.getBlock('comum');
      const invalid = {
        ...block.draft,
        translations: { en: { fields: { 'nao.existe': { label: 'X' } } } },
      };
      const saving = await rejection(catalog.saveBlockDraft('comum', { draft: invalid }));
      expect(saving.code).toBe('FUNCTION_BLOCK_INVALID');
      expect((await catalog.getBlock('comum')).draft).toEqual(block.draft);
    });

    it('recusa tradução de campo inexistente na publicação', async () => {
      const [template] = await db
        .select()
        .from(agentFunctionTemplate)
        .where(eq(agentFunctionTemplate.code, 'SDR'));
      await catalog.saveTemplateDraft('SDR', {
        draft: {
          ...template!.draft,
          translations: { es: { fields: { 'nao.existe': { label: 'X' } } } },
        },
      });
      const error = await rejection(catalog.publishTemplate('SDR', null));
      expect(error.code).toBe('FUNCTION_TEMPLATE_INVALID');
      // restaura o rascunho válido para os testes seguintes
      await catalog.saveTemplateDraft('SDR', { draft: template!.draft });
    });
  });
});
