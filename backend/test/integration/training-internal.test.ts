import { randomBytes, randomUUID } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../../src/config/env';
import { AgentRepository } from '../../src/modules/agents/agent.repository';
import type { GptMakerClient } from '../../src/modules/gptmaker/gptmaker.client';
import { KnowledgeIndexer } from '../../src/modules/knowledge/knowledge-indexer.service';
import type { KnowledgeIndexQueue } from '../../src/modules/knowledge/knowledge-index.queue';
import { KnowledgeRepository } from '../../src/modules/knowledge/knowledge.repository';
import { KnowledgeService } from '../../src/modules/knowledge/knowledge.service';
import type { OpenRouterEmbeddingsClient } from '../../src/modules/models';
import { AgentEvents } from '../../src/modules/agents/agent-events';
import { KnowledgeAgentListener } from '../../src/modules/knowledge/knowledge-agent.listener';
import { TrainingImageService } from '../../src/modules/training/training-image.service';
import { TrainingSyncService } from '../../src/modules/training/training-sync.service';
import { TrainingService } from '../../src/modules/training/training.service';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import type { ObjectStorage } from '../../src/shared/storage/object-storage';
import { FakeRedis } from '../support/fake-redis';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, tenant, training, trainingChunk } = schema;
const HOUR = 3_600_000;

function vectorOf(text: string): number[] {
  const vector = new Array<number>(schema.EMBEDDING_DIMENSIONS).fill(0);
  for (const word of text.toLowerCase().split(/\W+/).filter(Boolean)) {
    let hash = 0;
    for (const ch of word) hash = (hash * 31 + ch.charCodeAt(0)) % schema.EMBEDDING_DIMENSIONS;
    vector[hash] = (vector[hash] ?? 0) + 1;
  }
  return vector;
}

/** Qualquer chamada ao GPTMaker falha o teste: o agente interno não pode tocar nele. */
const forbiddenGptmaker = new Proxy(
  {},
  {
    get(_target, name) {
      return () => {
        throw new Error(`o agente interno chamou o GPTMaker: ${String(name)}`);
      };
    },
  },
) as unknown as GptMakerClient;

// Treinamento de texto em agente de motor interno (spec agent-knowledge-base; design D4).
describe('treinamento de texto em agente de motor interno', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let service: TrainingService;
  let sync: TrainingSyncService;
  let internalModelId: string;
  let gptmakerModelId: string;
  /** Pedidos de indexação; com `inline`, o worker os atende na hora. */
  let queued: Array<{ tenantId: string; trainingId: string }>;
  let inline: boolean;
  let embedFails: boolean;
  let knowledgeService: KnowledgeService;

  const ENV = {
    API_PUBLIC_URL: 'https://api.gptmaker.test',
    TRAINING_DEFAULT_MAX_TRAININGS: 2,
    TRAINING_DEFAULT_MAX_STORAGE_MB: 50,
    KNOWLEDGE_TOP_K: 4,
    KNOWLEDGE_MAX_DISTANCE: 0.6,
    EMBEDDING_PRICE_USD_PER_TOKEN: 0.00000002,
  } as Env;

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });

    const storage = {
      put: async () => {},
      presignedUrl: async () => 'https://storage.test/x',
      delete: async () => {},
    } as unknown as ObjectStorage;
    const embeddings = {
      model: 'fake/embedding',
      embed: async (texts: string[]) => {
        if (embedFails) throw new Error('provedor fora');
        return { vectors: texts.map(vectorOf), usage: { promptTokens: 5, reportedCostUsd: null } };
      },
    } as unknown as OpenRouterEmbeddingsClient;
    const repository = new KnowledgeRepository(db as never);
    const indexer = new KnowledgeIndexer(db as never, repository, embeddings);
    const queue = {
      enqueue: async (tenantId: string, trainingId: string) => {
        queued.push({ tenantId, trainingId });
        if (inline) await indexer.index(tenantId, trainingId);
      },
    } as unknown as KnowledgeIndexQueue;
    const knowledge = new KnowledgeService(repository, embeddings, queue, ENV);
    knowledgeService = knowledge;
    const redis = new FakeRedis().asRedis();
    service = new TrainingService(
      new AgentRepository(db),
      forbiddenGptmaker,
      storage,
      new TrainingImageService(storage, db, redis, ENV),
      db,
      redis,
      ENV,
      knowledge,
    );
    sync = new TrainingSyncService(forbiddenGptmaker, storage, db, redis);

    const [internal] = await db
      .insert(aiModel)
      .values({
        code: 'openai/interno',
        displayName: 'Interno',
        creditsPerResponse: 1,
        provider: 'openrouter',
        openrouterModelId: 'openai/interno',
        pricePromptUsd: '0.0000004',
        priceCompletionUsd: '0.0000016',
        priceSnapshotAt: new Date(),
      })
      .returning();
    internalModelId = internal!.id;
    const [gm] = await db
      .insert(aiModel)
      .values({ code: 'GPT_5_MINI', displayName: 'GPT-5 Mini', creditsPerResponse: 1 })
      .returning();
    gptmakerModelId = gm!.id;
  });

  afterAll(async () => {
    await pool.end();
    await postgres.stop();
  });

  beforeEach(() => {
    queued = [];
    inline = true;
    embedFails = false;
  });

  async function newAgent(options: { mirror?: boolean; model?: 'internal' | 'gptmaker' } = {}) {
    const code = randomBytes(3).toString('hex');
    const [owner] = await db
      .insert(tenant)
      .values({
        installationId: code,
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
      })
      .returning();
    const [row] = await db
      .insert(agent)
      .values({
        tenantId: owner!.id,
        gptmakerAgentId: options.mirror ? `gm-${randomUUID()}` : null,
        name: 'Atendente',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId: options.model === 'gptmaker' ? gptmakerModelId : internalModelId,
        webhookTokenHash: randomUUID(),
      })
      .returning();
    return { tenantId: owner!.id, agentId: row!.id };
  }

  const stored = async (id: string) =>
    (await db.select().from(training).where(eq(training.id, id)))[0]!;
  const chunkOf = async (id: string) =>
    (await db.select().from(trainingChunk).where(eq(trainingChunk.trainingId, id)))[0];
  const errorOf = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

  describe.each([
    ['sem espelho no GPTMaker', false],
    ['com espelho no GPTMaker (trocou de modelo)', true],
  ])('agente interno %s', (_name, mirror) => {
    it('cria o texto só no banco e o indexa, sem chamar o GPTMaker', async () => {
      const { tenantId, agentId } = await newAgent({ mirror });
      const view = await service.create(tenantId, agentId, {
        type: 'TEXT',
        text: 'Atendemos de segunda a sexta',
        tags: ['horario'],
      });

      const row = await stored(view.id);
      expect(row.gptmakerTrainingId).toBeNull();
      expect(row.status).toBe('DONE');
      expect(await chunkOf(row.id)).toMatchObject({
        content: 'Atendemos de segunda a sexta',
        tags: ['horario'],
      });
      expect(queued).toEqual([{ tenantId, trainingId: row.id }]);
    });

    it('site e vídeo são recusados, sem criar nada', async () => {
      const { tenantId, agentId } = await newAgent({ mirror });
      for (const input of [
        {
          type: 'WEBSITE',
          url: 'https://loja.com.br',
          trainingSubPages: false,
          trainingInterval: 'NEVER',
        },
        { type: 'VIDEO', url: 'https://youtu.be/abc' },
      ] as const) {
        const error = await errorOf(service.create(tenantId, agentId, input));
        expect(error).toMatchObject({ code: 'TRAINING_TYPE_UNAVAILABLE_ENGINE' });
      }
      const rows = await db.select().from(training).where(eq(training.agentId, agentId));
      expect(rows).toHaveLength(0);
    });

    it('editar o texto volta a processando e reindexa; o trecho antigo vale até o novo', async () => {
      const { tenantId, agentId } = await newAgent({ mirror });
      const created = await service.create(tenantId, agentId, {
        type: 'TEXT',
        text: 'Texto antigo',
      });

      inline = false;
      const edited = await service.updateText(tenantId, agentId, created.id, {
        text: 'Texto novo',
      });

      expect(edited.status).toBe('PROCESSING');
      expect((await chunkOf(created.id))!.content).toBe('Texto antigo');
      expect(queued.at(-1)).toEqual({ tenantId, trainingId: created.id });

      inline = true;
      await service.updateText(tenantId, agentId, created.id, { text: 'Texto novíssimo' });
      expect((await chunkOf(created.id))!.content).toBe('Texto novíssimo');
      expect((await stored(created.id)).status).toBe('DONE');
    });

    it('texto igual não reindexa', async () => {
      const { tenantId, agentId } = await newAgent({ mirror });
      const created = await service.create(tenantId, agentId, { type: 'TEXT', text: 'Igual' });
      const before = queued.length;
      await service.updateText(tenantId, agentId, created.id, { text: 'Igual' });
      expect(queued).toHaveLength(before);
    });

    it('tags e validade novas chegam ao trecho sem refazer o vetor', async () => {
      const { tenantId, agentId } = await newAgent({ mirror });
      const created = await service.create(tenantId, agentId, { type: 'TEXT', text: 'Promoção' });
      const before = queued.length;
      const expiresAt = new Date(Date.now() + HOUR).toISOString();

      await service.updateSettings(tenantId, agentId, created.id, { tags: ['promo'], expiresAt });

      expect(queued).toHaveLength(before);
      const chunk = await chunkOf(created.id);
      expect(chunk!.tags).toEqual(['promo']);
      expect(chunk!.expiresAt?.toISOString()).toBe(expiresAt);
    });

    it('apagar remove o trecho e marca o treinamento como removido', async () => {
      const { tenantId, agentId } = await newAgent({ mirror });
      const created = await service.create(tenantId, agentId, { type: 'TEXT', text: 'Apagar' });

      await service.remove(tenantId, agentId, created.id);

      expect((await stored(created.id)).deletedAt).not.toBeNull();
      expect(await chunkOf(created.id)).toBeUndefined();
    });

    it('treinamento falho pode ser reenviado e volta a ser indexado', async () => {
      const { tenantId, agentId } = await newAgent({ mirror });
      embedFails = true;
      const created = await service.create(tenantId, agentId, { type: 'TEXT', text: 'Falha' });
      expect((await stored(created.id)).status).toBe('FAILED');

      embedFails = false;
      const retried = await service.retry(tenantId, agentId, created.id);

      expect(retried.status).toBe('PROCESSING');
      expect((await stored(created.id)).status).toBe('DONE');
      expect(await chunkOf(created.id)).toBeDefined();
    });

    it('expirar retira o trecho, sem chamar o GPTMaker', async () => {
      const { tenantId, agentId } = await newAgent({ mirror });
      const created = await service.create(tenantId, agentId, {
        type: 'TEXT',
        text: 'Vence logo',
        expiresAt: new Date(Date.now() + HOUR).toISOString(),
      });

      const expired = await service.expire(
        { id: created.id, tenantId, agentId },
        new Date(Date.now() + 2 * HOUR),
      );

      expect(expired).toBe(true);
      expect((await stored(created.id)).status).toBe('EXPIRED');
      expect(await chunkOf(created.id)).toBeUndefined();
    });
  });

  it('respeita o limite de treinamentos do plano', async () => {
    const { tenantId, agentId } = await newAgent();
    await service.create(tenantId, agentId, { type: 'TEXT', text: 'Um' });
    await service.create(tenantId, agentId, { type: 'TEXT', text: 'Dois' });
    const error = await errorOf(service.create(tenantId, agentId, { type: 'TEXT', text: 'Três' }));
    expect(error).toMatchObject({ code: 'PLAN_TRAINING_LIMIT' });
  });

  it('agente de outro tenant responde como não encontrado', async () => {
    const a = await newAgent();
    const b = await newAgent();
    const error = await errorOf(
      service.create(b.tenantId, a.agentId, { type: 'TEXT', text: 'Invasão' }),
    );
    expect(error).toMatchObject({ status: 404 });
    const rows = await db.select().from(training).where(eq(training.agentId, a.agentId));
    expect(rows).toHaveLength(0);
  });

  it('a sincronização com o GPTMaker ignora o agente interno que mantém o espelho', async () => {
    const { tenantId, agentId } = await newAgent({ mirror: true });
    await service.create(tenantId, agentId, { type: 'TEXT', text: 'Só local' });
    // O GPTMaker falso explode se for chamado: o agente interno não pode entrar na rodada.
    const summary = await sync.syncAll();
    expect(summary.agentsFailed).toBe(0);
    const [row] = await db.select().from(training).where(eq(training.agentId, agentId));
    expect(row!.status).toBe('DONE');
    expect(row!.deletedAt).toBeNull();
  });

  describe('troca para o motor interno', () => {
    const switched = async (owner: { tenantId: string; agentId: string }) => {
      const events = new AgentEvents();
      new KnowledgeAgentListener(events, knowledgeService).onModuleInit();
      await events.emit({ ...owner, kind: 'engine-changed' });
    };

    it('indexa os textos que o agente já tinha, sem tocar no que já está indexado nem no apagado', async () => {
      const owner = await newAgent({ mirror: true, model: 'internal' });
      const row = (content: string, over: Partial<typeof training.$inferInsert> = {}) =>
        db
          .insert(training)
          .values({ ...owner, type: 'TEXT', content, status: 'DONE', ...over })
          .returning()
          .then(([r]) => r!);
      const old1 = await row('Texto antigo um', { gptmakerTrainingId: 'gm-1' });
      const old2 = await row('Texto antigo dois', { gptmakerTrainingId: 'gm-2' });
      const gone = await row('Apagado', { deletedAt: new Date() });
      const expired = await row('Vencido', { expiresAt: new Date(Date.now() - HOUR) });
      const site = await row('x', { type: 'WEBSITE', content: null, url: 'https://a.com' });

      await switched(owner);

      const ids = queued.map((q) => q.trainingId).sort();
      expect(ids).toEqual([old1.id, old2.id].sort());
      for (const skipped of [gone, expired, site]) expect(ids).not.toContain(skipped.id);
      for (const done of [old1, old2]) expect(await chunkOf(done.id)).toBeDefined();

      // Trocar de novo não refaz o que já está indexado.
      queued = [];
      await switched(owner);
      expect(queued).toEqual([]);
    });

    it('agente que continua no GPTMaker não indexa nada', async () => {
      const owner = await newAgent({ mirror: true, model: 'gptmaker' });
      await db.insert(training).values({
        ...owner,
        type: 'TEXT',
        content: 'Texto',
        status: 'DONE',
        gptmakerTrainingId: 'gm-9',
      });
      await switched(owner);
      expect(queued).toEqual([]);
    });
  });

  it('agente do GPTMaker segue o caminho de sempre (exige o espelho)', async () => {
    const { tenantId, agentId } = await newAgent({ model: 'gptmaker', mirror: false });
    const error = await errorOf(service.create(tenantId, agentId, { type: 'TEXT', text: 'x' }));
    expect(error).toMatchObject({ code: 'AGENT_WITHOUT_GPTMAKER' });
  });
});
