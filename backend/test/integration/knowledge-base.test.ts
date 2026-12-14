import { randomBytes, randomUUID } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type Redis from 'ioredis';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KnowledgeIndexConsumer } from '../../src/modules/knowledge/knowledge-index.consumer';
import { KnowledgeIndexer } from '../../src/modules/knowledge/knowledge-indexer.service';
import { KnowledgeRepository } from '../../src/modules/knowledge/knowledge.repository';
import { KnowledgeService } from '../../src/modules/knowledge/knowledge.service';
import { OpenRouterEmbeddingsError } from '../../src/modules/models';
import type { OpenRouterEmbeddingsClient } from '../../src/modules/models';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, tenant, training, trainingChunk } = schema;
const DIMS = schema.EMBEDDING_DIMENSIONS;
const HOUR = 3_600_000;

/** Vetor determinístico: cada palavra liga uma posição; a similaridade segue as palavras em comum. */
function vectorOf(text: string): number[] {
  const vector = new Array<number>(DIMS).fill(0);
  for (const word of text.toLowerCase().split(/\W+/).filter(Boolean)) {
    let hash = 0;
    for (const ch of word) hash = (hash * 31 + ch.charCodeAt(0)) % DIMS;
    vector[hash] = (vector[hash] ?? 0) + 1;
  }
  return vector;
}

class FakeEmbeddings {
  readonly model = 'fake/embedding';
  calls = 0;
  /** Roda durante a chamada (simula edição do texto no meio da indexação). */
  during: (() => Promise<void>) | null = null;
  failure: OpenRouterEmbeddingsError | null = null;

  async embed(texts: string[]) {
    this.calls += 1;
    if (this.during) await this.during();
    if (this.failure) throw this.failure;
    return {
      vectors: texts.map(vectorOf),
      usage: { promptTokens: texts.join(' ').split(' ').length, reportedCostUsd: null },
    };
  }
}

// Base de conhecimento do motor interno (spec agent-knowledge-base; design D2, D3, D5).
describe('base de conhecimento: indexação e busca', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let embeddings: FakeEmbeddings;
  let repository: KnowledgeRepository;
  let indexer: KnowledgeIndexer;
  let consumer: KnowledgeIndexConsumer;

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
  });

  afterAll(async () => {
    await pool.end();
    await postgres.stop();
  });

  beforeEach(() => {
    embeddings = new FakeEmbeddings();
    repository = new KnowledgeRepository(db as never);
    indexer = new KnowledgeIndexer(
      db as never,
      repository,
      embeddings as unknown as OpenRouterEmbeddingsClient,
    );
    consumer = new KnowledgeIndexConsumer(indexer, db as never, {} as Redis);
  });

  async function newAgent(provider: 'openrouter' | 'gptmaker' = 'openrouter') {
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
    const [model] = await db
      .insert(aiModel)
      .values({
        code: `m-${code}`,
        displayName: 'Modelo',
        creditsPerResponse: 1,
        provider,
        ...(provider === 'openrouter' && {
          openrouterModelId: `openai/m-${code}`,
          pricePromptUsd: '0.0000004',
          priceCompletionUsd: '0.0000016',
          priceSnapshotAt: new Date(),
        }),
      })
      .returning();
    const [row] = await db
      .insert(agent)
      .values({
        tenantId: owner!.id,
        gptmakerAgentId: provider === 'gptmaker' ? `gm-${randomUUID()}` : null,
        name: 'Atendente',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId: model!.id,
        webhookTokenHash: randomUUID(),
      })
      .returning();
    return { tenantId: owner!.id, agentId: row!.id, modelId: model!.id };
  }

  async function newTraining(
    owner: { tenantId: string; agentId: string },
    content: string,
    over: Partial<typeof training.$inferInsert> = {},
  ) {
    const [row] = await db
      .insert(training)
      .values({ tenantId: owner.tenantId, agentId: owner.agentId, type: 'TEXT', content, ...over })
      .returning();
    return row!;
  }

  const stored = async (id: string) =>
    (await db.select().from(training).where(eq(training.id, id)))[0]!;
  const chunkOf = async (id: string) =>
    (await db.select().from(trainingChunk).where(eq(trainingChunk.trainingId, id)))[0];

  const search = (owner: { tenantId: string; agentId: string }, text: string, over = {}) =>
    repository.search({
      tenantId: owner.tenantId,
      agentId: owner.agentId,
      embedding: vectorOf(text),
      limit: 4,
      maxDistance: 0.6,
      ...over,
    });

  it('a extensão pgvector e a tabela existem após as migrations', async () => {
    const { rows } = await pool.query("select extname from pg_extension where extname = 'vector'");
    expect(rows).toHaveLength(1);
  });

  describe('indexação', () => {
    it('grava o trecho, marca concluído e guarda o modelo de embedding', async () => {
      const owner = await newAgent();
      const t = await newTraining(owner, 'Atendemos de segunda a sexta das 9h às 18h', {
        tags: ['horario'],
      });

      expect(await indexer.index(owner.tenantId, t.id)).toBe('indexed');

      const chunk = await chunkOf(t.id);
      expect(chunk).toMatchObject({
        tenantId: owner.tenantId,
        agentId: owner.agentId,
        content: 'Atendemos de segunda a sexta das 9h às 18h',
        embeddingModel: 'fake/embedding',
        tags: ['horario'],
      });
      const after = await stored(t.id);
      expect(after.status).toBe('DONE');
      // O andamento não conta como edição do texto.
      expect(after.updatedAt.getTime()).toBe(t.updatedAt.getTime());
    });

    it('reindexar troca o trecho em vez de duplicar', async () => {
      const owner = await newAgent();
      const t = await newTraining(owner, 'Primeiro texto');
      await indexer.index(owner.tenantId, t.id);
      await db.update(training).set({ content: 'Segundo texto' }).where(eq(training.id, t.id));
      await indexer.index(owner.tenantId, t.id);

      const chunks = await db
        .select()
        .from(trainingChunk)
        .where(eq(trainingChunk.trainingId, t.id));
      expect(chunks).toHaveLength(1);
      expect(chunks[0]!.content).toBe('Segundo texto');
    });

    it('texto editado durante a indexação: descarta o resultado velho', async () => {
      const owner = await newAgent();
      const t = await newTraining(owner, 'Texto antigo');
      embeddings.during = async () => {
        await db.update(training).set({ content: 'Texto novo' }).where(eq(training.id, t.id));
      };

      expect(await indexer.index(owner.tenantId, t.id)).toBe('stale');
      expect(await chunkOf(t.id)).toBeUndefined();
    });

    it.each([
      [
        'agente do GPTMaker',
        async () => {
          const o = await newAgent('gptmaker');
          return { o, t: await newTraining(o, 'texto') };
        },
      ],
      [
        'treinamento apagado',
        async () => {
          const o = await newAgent();
          return { o, t: await newTraining(o, 'texto', { deletedAt: new Date() }) };
        },
      ],
      [
        'treinamento expirado',
        async () => {
          const o = await newAgent();
          return { o, t: await newTraining(o, 'texto', { status: 'EXPIRED' }) };
        },
      ],
      [
        'treinamento de site',
        async () => {
          const o = await newAgent();
          return {
            o,
            t: await newTraining(o, 'x', { type: 'WEBSITE', content: null, url: 'https://a.com' }),
          };
        },
      ],
    ])('ignora %s, sem chamar o provedor', async (_nome, make) => {
      const { o, t } = await make();
      expect(await indexer.index(o.tenantId, t.id)).toBe('skipped');
      expect(embeddings.calls).toBe(0);
      expect(await chunkOf(t.id)).toBeUndefined();
    });

    it('treinamento de outro tenant não é indexado com o tenant errado', async () => {
      const a = await newAgent();
      const b = await newAgent();
      const t = await newTraining(a, 'texto do a');
      expect(await indexer.index(b.tenantId, t.id)).toBe('skipped');
      expect(await chunkOf(t.id)).toBeUndefined();
    });

    it('falha permanente: treinamento falho, com mensagem que não traz o conteúdo', async () => {
      const owner = await newAgent();
      const t = await newTraining(owner, 'CPF 123.456.789-00 do cliente');
      embeddings.failure = new OpenRouterEmbeddingsError('UNAUTHORIZED', 'recusado', 401);

      expect(await indexer.index(owner.tenantId, t.id)).toBe('failed');
      const after = await stored(t.id);
      expect(after.status).toBe('FAILED');
      expect(after.error).not.toContain('123.456.789-00');
      expect(after.error).not.toContain('recusado');
    });

    it('falha transitória: continua em processamento para a varredura retomar', async () => {
      const owner = await newAgent();
      const t = await newTraining(owner, 'texto');
      embeddings.failure = new OpenRouterEmbeddingsError('UPSTREAM', 'fora', 503);

      expect(await indexer.index(owner.tenantId, t.id)).toBe('retry');
      expect((await stored(t.id)).status).toBe('PROCESSING');
    });
  });

  describe('busca', () => {
    it('devolve só os trechos próximos, do mais para o menos relevante', async () => {
      const owner = await newAgent();
      for (const text of [
        'Horário de atendimento: segunda a sexta das 9h às 18h',
        'Aceitamos pagamento por pix e cartão de crédito',
        'Política de troca e devolução em até 7 dias',
      ]) {
        const t = await newTraining(owner, text);
        await indexer.index(owner.tenantId, t.id);
      }

      const found = await search(owner, 'qual o horário de atendimento');
      expect(found[0]!.content).toContain('Horário de atendimento');
      expect(found.map((f) => f.content)).not.toContain(
        'Política de troca e devolução em até 7 dias',
      );
      expect(found[0]!.distance).toBeLessThan(0.6);
    });

    it('busca que falha depois do embedding mantém o custo já pago', async () => {
      const owner = await newAgent();
      const failing = {
        search: async () => {
          throw new Error('banco fora');
        },
      } as unknown as KnowledgeRepository;
      const service = new KnowledgeService(
        failing,
        embeddings as unknown as OpenRouterEmbeddingsClient,
        {} as never,
        {
          KNOWLEDGE_TOP_K: 4,
          KNOWLEDGE_MAX_DISTANCE: 0.6,
          EMBEDDING_PRICE_USD_PER_TOKEN: 0.00001,
        } as never,
      );

      const result = await service.search({
        tenantId: owner.tenantId,
        agentId: owner.agentId,
        text: 'qual o horário',
      });

      expect(result.snippets).toEqual([]);
      expect(result.usage?.tokens).toBe(3);
      expect(result.usage?.costUsd).toBeCloseTo(0.00003);
    });

    it('nada relevante: lista vazia', async () => {
      const owner = await newAgent();
      const t = await newTraining(owner, 'Aceitamos pix');
      await indexer.index(owner.tenantId, t.id);
      expect(await search(owner, 'zzz qqq www')).toEqual([]);
    });

    it('não devolve trecho de outro agente nem de outro tenant', async () => {
      const a = await newAgent();
      const b = await newAgent();
      const sameTenantOther = await db
        .insert(agent)
        .values({
          tenantId: a.tenantId,
          gptmakerAgentId: null,
          name: 'Outro',
          type: 'SUPPORT',
          communicationType: 'NORMAL',
          modelId: a.modelId,
          webhookTokenHash: randomUUID(),
        })
        .returning();
      const text = 'Horário de atendimento das 9h às 18h';
      for (const owner of [a, b, { tenantId: a.tenantId, agentId: sameTenantOther[0]!.id }]) {
        const t = await newTraining(owner, text);
        await indexer.index(owner.tenantId, t.id);
      }

      const found = await search(a, text);
      expect(found).toHaveLength(1);
      const rows = await db
        .select()
        .from(trainingChunk)
        .where(eq(trainingChunk.agentId, a.agentId));
      expect(rows).toHaveLength(1);
    });

    it('acha os trechos do agente mesmo com centenas de trechos mais próximos de outros agentes', async () => {
      const target = await newAgent();
      const crowd = await newAgent();
      const query = 'preço do plano mensal';
      for (const text of ['plano mensal custa cem reais', 'o preço varia por plano']) {
        const t = await newTraining(target, text);
        await indexer.index(target.tenantId, t.id);
      }
      // 400 trechos de outro agente idênticos à pergunta: todos mais próximos que os do alvo.
      const literal = `[${vectorOf(query).join(',')}]`;
      // `training_id` é único: um trecho só por treinamento; cria um treinamento por trecho.
      for (let i = 0; i < 400; i += 1) {
        const t = await newTraining(crowd, `ruído ${i}`);
        await pool.query(
          `insert into training_chunk (tenant_id, agent_id, training_id, content, embedding, embedding_model)
           values ($1, $2, $3, $4, $5::vector, 'fake')`,
          [crowd.tenantId, crowd.agentId, t.id, `ruído ${i}`, literal],
        );
      }

      const found = await search(target, query, { maxDistance: 1.5 });
      expect(found.length).toBe(2);
    }, 120_000);

    it('trecho expirado não é devolvido, mesmo antes do job de expiração', async () => {
      const owner = await newAgent();
      const t = await newTraining(owner, 'Promoção válida até ontem', {
        expiresAt: new Date(Date.now() + HOUR),
      });
      await indexer.index(owner.tenantId, t.id);
      expect(await search(owner, 'promoção válida')).toHaveLength(1);

      const found = await repository.search({
        tenantId: owner.tenantId,
        agentId: owner.agentId,
        embedding: vectorOf('promoção válida'),
        limit: 4,
        maxDistance: 0.6,
        now: new Date(Date.now() + 2 * HOUR),
      });
      expect(found).toEqual([]);
    });

    it('sem maxDistance devolve o mais próximo mesmo longe, sempre só do tenant e agente e dentro da validade', async () => {
      const mine = await newAgent();
      const other = await newAgent();
      const near = await newTraining(mine, 'Valor inicial sistema solar');
      const theirs = await newTraining(other, 'Valor inicial sistema solar');
      const old = await newTraining(mine, 'Valor inicial sistema solar expirado', {
        expiresAt: new Date(Date.now() + HOUR),
      });
      for (const t of [near, theirs, old]) await indexer.index(t.tenantId, t.id);

      const found = await repository.search({
        tenantId: mine.tenantId,
        agentId: mine.agentId,
        embedding: vectorOf('nada em comum aqui'),
        limit: 4,
        now: new Date(Date.now() + 2 * HOUR),
      });

      // Só o do próprio agente e ainda válido, mesmo muito longe do que foi perguntado.
      expect(found.map((chunk) => chunk.trainingId)).toEqual([near.id]);
      expect(found[0]!.distance).toBeGreaterThan(0.6);
    });

    it('apagar o treinamento tira o trecho da busca', async () => {
      const owner = await newAgent();
      const t = await newTraining(owner, 'Texto para apagar');
      await indexer.index(owner.tenantId, t.id);
      await repository.removeByTraining(owner.tenantId, t.id);
      expect(await search(owner, 'texto para apagar')).toEqual([]);
    });

    it('traz o token da imagem do texto, e deixa de trazer quando ela é removida', async () => {
      const owner = await newAgent();
      const [image] = await db
        .insert(schema.trainingImage)
        .values({
          tenantId: owner.tenantId,
          agentId: owner.agentId,
          objectKey: `img/${randomUUID()}`,
          fileName: 'tabela.png',
          mimetype: 'image/png',
          sizeBytes: 10,
        })
        .returning();
      const t = await newTraining(owner, 'Tabela de preços', { imageId: image!.id });
      await indexer.index(owner.tenantId, t.id);
      const lexical = () =>
        repository.searchLexical({
          tenantId: owner.tenantId,
          agentId: owner.agentId,
          text: 'tabela de preços',
          embedding: vectorOf('tabela de preços'),
          limit: 4,
          minRank: 0,
        });

      expect((await search(owner, 'tabela de preços'))[0]!.imageToken).toBe(image!.publicToken);
      expect((await lexical())[0]!.imageToken).toBe(image!.publicToken);

      await db
        .update(schema.trainingImage)
        .set({ deletedAt: new Date() })
        .where(eq(schema.trainingImage.id, image!.id));

      expect((await search(owner, 'tabela de preços'))[0]!.imageToken).toBeNull();
      expect((await lexical())[0]!.imageToken).toBeNull();
    });

    it('syncMeta atualiza tags e validade sem refazer o vetor', async () => {
      const owner = await newAgent();
      const t = await newTraining(owner, 'Texto com validade');
      await indexer.index(owner.tenantId, t.id);
      const expiresAt = new Date(Date.now() - HOUR);
      await repository.syncMeta(owner.tenantId, t.id, { tags: ['a'], expiresAt, imageId: null });

      expect((await chunkOf(t.id))!.tags).toEqual(['a']);
      expect(await search(owner, 'texto com validade')).toEqual([]);
      expect(embeddings.calls).toBe(1);
    });
  });

  // Busca por palavras junto com a por sentido (change busca-hibrida-conhecimento).
  describe('busca híbrida', () => {
    const hybridService = (maxDistance = 0.3) =>
      new KnowledgeService(
        repository,
        embeddings as unknown as OpenRouterEmbeddingsClient,
        {} as never,
        {
          KNOWLEDGE_TOP_K: 4,
          KNOWLEDGE_MAX_DISTANCE: maxDistance,
          KNOWLEDGE_HYBRID_ENABLED: true,
          KNOWLEDGE_LEXICAL_MIN_RANK: 0.01,
          EMBEDDING_PRICE_USD_PER_TOKEN: 0,
        } as never,
      );
    const ask = (
      owner: { tenantId: string; agentId: string },
      text: string,
      service = hybridService(),
    ) => service.search({ tenantId: owner.tenantId, agentId: owner.agentId, text });
    const indexed = async (
      owner: { tenantId: string; agentId: string },
      text: string,
      over = {},
    ) => {
      const t = await newTraining(owner, text, over);
      await indexer.index(owner.tenantId, t.id);
      return t;
    };

    it('termo exato entra mesmo com a pergunta distante em sentido', async () => {
      const owner = await newAgent();
      const t = await indexed(owner, 'O modelo ZX-900 tem garantia de 2 anos');
      await indexed(owner, 'Aceitamos pagamento por pix e cartão de crédito');

      const result = await ask(owner, 'Qual o valor do ZX-900');

      expect(result.sources?.map((s) => [s.trainingId, s.origin])).toEqual([[t.id, 'LEXICAL']]);
      expect(result.sources![0]!.distance).toBeGreaterThan(0.3);
    });

    it('só por sentido, acima do limite, continua de fora', async () => {
      const owner = await newAgent();
      await indexed(owner, 'Aceitamos pagamento por pix e cartão de crédito');

      const result = await ask(owner, 'posso pagar parcelado');

      expect(result.snippets).toEqual([]);
      expect(result.lookup?.empty).toBe('ABOVE_LIMIT');
    });

    it('ignora acento e plural', async () => {
      const owner = await newAgent();
      const t = await indexed(owner, 'Atenção: fazemos entregas em São Paulo');

      const found = await repository.searchLexical({
        tenantId: owner.tenantId,
        agentId: owner.agentId,
        text: 'entrega sao paulo',
        embedding: vectorOf('entrega sao paulo'),
        limit: 4,
        minRank: 0,
      });

      expect(found.map((f) => f.trainingId)).toEqual([t.id]);
    });

    it('negação e aspas na pergunta não excluem nem mudam a busca', async () => {
      const owner = await newAgent();
      const t = await indexed(owner, 'O modelo ZX-900 tem garantia de dois anos');
      const lexical = (text: string) =>
        repository.searchLexical({
          tenantId: owner.tenantId,
          agentId: owner.agentId,
          text,
          embedding: vectorOf(text),
          limit: 4,
          minRank: 0,
        });

      for (const text of ['ZX-900 -garantia', '"ZX-900" !garantia', 'ZX-900 garantia']) {
        expect((await lexical(text)).map((f) => f.trainingId)).toEqual([t.id]);
      }
    });

    it('pergunta só de palavras comuns não acha nada e não dá erro', async () => {
      const owner = await newAgent();
      await indexed(owner, 'O modelo ZX-900 tem garantia');

      const found = await repository.searchLexical({
        tenantId: owner.tenantId,
        agentId: owner.agentId,
        text: 'de o que para',
        embedding: vectorOf('de o que para'),
        limit: 4,
        minRank: 0,
      });

      expect(found).toEqual([]);
    });

    it('não entrega trecho de outro agente nem de outro tenant', async () => {
      const mine = await newAgent();
      const sameTenantOther = await (async () => {
        const [row] = await db
          .insert(agent)
          .values({
            tenantId: mine.tenantId,
            gptmakerAgentId: null,
            name: 'Outro',
            type: 'SUPPORT',
            communicationType: 'NORMAL',
            modelId: mine.modelId,
            webhookTokenHash: randomUUID(),
          })
          .returning();
        return { tenantId: mine.tenantId, agentId: row!.id };
      })();
      const otherTenant = await newAgent();
      await indexed(sameTenantOther, 'O modelo ZX-900 tem garantia');
      await indexed(otherTenant, 'O modelo ZX-900 tem garantia');

      const result = await ask(mine, 'ZX-900');

      expect(result.snippets).toEqual([]);
    });

    it('treinamento expirado com o termo não é entregue, mesmo sem a rotina de expiração', async () => {
      const owner = await newAgent();
      await indexed(owner, 'O modelo ZX-900 tem garantia', {
        expiresAt: new Date(Date.now() + HOUR),
      });
      const found = (now: Date) =>
        repository.searchLexical({
          tenantId: owner.tenantId,
          agentId: owner.agentId,
          text: 'ZX-900',
          embedding: vectorOf('ZX-900'),
          limit: 4,
          minRank: 0,
          now,
        });

      expect(await found(new Date())).toHaveLength(1);
      expect(await found(new Date(Date.now() + 2 * HOUR))).toEqual([]);
    });

    it('o texto reindexado passa a ser achado pelo novo termo', async () => {
      const owner = await newAgent();
      const t = await indexed(owner, 'Atendemos de segunda a sexta');
      await db
        .update(training)
        .set({ content: 'Atendemos também aos sábados' })
        .where(eq(training.id, t.id));
      await indexer.index(owner.tenantId, t.id);

      const result = await ask(owner, 'sábados');

      expect(result.sources?.map((s) => s.trainingId)).toEqual([t.id]);
    });
  });

  describe('varredura', () => {
    it('indexa o texto já concluído de agente que acabou de trocar para o motor interno', async () => {
      const owner = await newAgent();
      const t = await newTraining(owner, 'Texto antigo do GPTMaker', { status: 'DONE' });

      const result = await consumer.runSweep();

      expect(result.indexed).toBeGreaterThanOrEqual(1);
      expect(await chunkOf(t.id)).toBeDefined();
    });

    it('texto vazio não entra na varredura nem na lista de não indexados', async () => {
      const owner = await newAgent();
      const empty = await newTraining(owner, '   ', { status: 'DONE' });
      const nul = await newTraining(owner, '', { status: 'DONE', content: null });

      const before = embeddings.calls;
      await consumer.runSweep();

      expect(embeddings.calls).toBe(before);
      const ids = await repository.unindexedTrainingIds(owner.tenantId, owner.agentId);
      expect(ids).not.toContain(empty.id);
      expect(ids).not.toContain(nul.id);
    });

    it('não mexe em treinamento em processamento recente, de agente GPTMaker, expirado ou falho', async () => {
      const owner = await newAgent();
      const gm = await newAgent('gptmaker');
      const recent = await newTraining(owner, 'recente', { status: 'PROCESSING' });
      const remote = await newTraining(gm, 'gptmaker', { status: 'DONE' });
      const expired = await newTraining(owner, 'expirado', {
        status: 'DONE',
        expiresAt: new Date(Date.now() - HOUR),
      });
      const failed = await newTraining(owner, 'falho', { status: 'FAILED' });

      await consumer.runSweep();

      for (const t of [recent, remote, expired, failed])
        expect(await chunkOf(t.id)).toBeUndefined();
    });

    it('retoma o que ficou em processamento há mais de 3 minutos', async () => {
      const owner = await newAgent();
      const t = await newTraining(owner, 'Parado');
      await db
        .update(training)
        .set({ updatedAt: new Date(Date.now() - 10 * 60_000) })
        .where(eq(training.id, t.id));

      await consumer.runSweep();

      expect(await chunkOf(t.id)).toBeDefined();
      expect((await stored(t.id)).status).toBe('DONE');
    });

    it('texto editado depois do trecho é reindexado', async () => {
      const owner = await newAgent();
      const t = await newTraining(owner, 'Versão um');
      await indexer.index(owner.tenantId, t.id);
      await db
        .update(training)
        .set({
          content: 'Versão dois',
          status: 'PROCESSING',
          updatedAt: new Date(Date.now() + 1000),
        })
        .where(eq(training.id, t.id));
      // Faz o treinamento parecer parado há tempo (editado depois do trecho, mas há mais de 3 min).
      await pool.query(
        "update training_chunk set updated_at = now() - interval '20 minutes' where training_id = $1",
        [t.id],
      );
      await pool.query(
        "update training set updated_at = now() - interval '10 minutes' where id = $1",
        [t.id],
      );

      await consumer.runSweep();

      expect((await chunkOf(t.id))!.content).toBe('Versão dois');
    });

    it('desiste depois de um dia em processamento', async () => {
      const owner = await newAgent();
      const t = await newTraining(owner, 'Nunca indexa');
      embeddings.failure = new OpenRouterEmbeddingsError('UPSTREAM', 'fora', 503);
      await db
        .update(training)
        .set({ updatedAt: new Date(Date.now() - 25 * HOUR) })
        .where(eq(training.id, t.id));

      const result = await consumer.runSweep();

      expect(result.gaveUp).toBeGreaterThanOrEqual(1);
      expect((await stored(t.id)).status).toBe('FAILED');
    });
  });

  it('o limite de trechos por treinamento é um: reindexar nunca cria um segundo', async () => {
    const owner = await newAgent();
    const t = await newTraining(owner, 'Único');
    await indexer.index(owner.tenantId, t.id);
    await indexer.index(owner.tenantId, t.id);
    const { rows } = await pool.query(
      'select count(*)::int as n from training_chunk where training_id = $1',
      [t.id],
    );
    expect(rows[0].n).toBe(1);
  });
});
