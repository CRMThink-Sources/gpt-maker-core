import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq, sql } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type Redis from 'ioredis';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../../src/config/env';
import { ConversationHistoryRepository } from '../../src/modules/engine/conversation-history.repository';
import { ConversationHistoryService } from '../../src/modules/engine/conversation-history.service';
import { ConversationRetentionJob } from '../../src/modules/engine/conversation-retention.job';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import type { Database } from '../../src/shared/database/database.module';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, conversationMessage, tenant } = schema;

/** Histórico do motor interno (spec internal-engine: isolamento, cifra, corte e retenção). */
describe('histórico das conversas do motor interno', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let service: ConversationHistoryService;
  let repository: ConversationHistoryRepository;
  let job: ConversationRetentionJob;
  let modelId: string;

  const unique = () => randomBytes(4).toString('hex');

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    repository = new ConversationHistoryRepository(db as unknown as Database);
    service = new ConversationHistoryService(repository);
    // O job não usa o Redis na `purge`; o lock só entra no `run` agendado.
    job = new ConversationRetentionJob(
      repository,
      { ENGINE_HISTORY_RETENTION_DAYS: 90 } as Env,
      { set: async () => null, eval: async () => null } as unknown as Redis,
    );
    const [model] = await db
      .insert(aiModel)
      .values({ code: `M_${unique()}`, displayName: 'Modelo', creditsPerResponse: 1 })
      .returning();
    modelId = model!.id;
  });

  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  async function newAgent() {
    const code = unique();
    const [t] = await db
      .insert(tenant)
      .values({
        installationId: code,
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
      })
      .returning();
    const [a] = await db
      .insert(agent)
      .values({
        tenantId: t!.id,
        gptmakerAgentId: null,
        name: 'Bruna',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId,
        webhookTokenHash: unique(),
      })
      .returning();
    return { tenantId: t!.id, agentId: a!.id };
  }

  const turn = (n: number) => [
    { role: 'USER' as const, content: `pergunta ${n}` },
    { role: 'ASSISTANT' as const, content: `resposta ${n}` },
  ];

  it('lê em ordem cronológica o que foi gravado', async () => {
    const { tenantId, agentId } = await newAgent();
    await service.append(tenantId, agentId, 'd1', turn(1));
    await service.append(tenantId, agentId, 'd1', turn(2));

    const loaded = await service.load(tenantId, agentId, 'd1', 10_000);
    expect(loaded.map((m) => m.content)).toEqual([
      'pergunta 1',
      'resposta 1',
      'pergunta 2',
      'resposta 2',
    ]);
  });

  it('isolamento: mesmo diálogo em outro tenant ou agente não enxerga as mensagens', async () => {
    const a = await newAgent();
    const b = await newAgent();
    await service.append(a.tenantId, a.agentId, 'mesmo-dialogo', turn(1));
    await service.append(b.tenantId, b.agentId, 'mesmo-dialogo', turn(9));

    expect((await service.load(a.tenantId, a.agentId, 'mesmo-dialogo', 10_000)).length).toBe(2);
    expect(
      (await service.load(b.tenantId, b.agentId, 'mesmo-dialogo', 10_000)).map((m) => m.content),
    ).toEqual(['pergunta 9', 'resposta 9']);
    // Tenant de um com o agente do outro: nada.
    expect(await service.load(a.tenantId, b.agentId, 'mesmo-dialogo', 10_000)).toEqual([]);
  });

  it('o conteúdo fica cifrado no banco', async () => {
    const { tenantId, agentId } = await newAgent();
    await service.append(tenantId, agentId, 'seg', [
      { role: 'USER', content: 'meu CPF é 123.456.789-00' },
    ]);
    const raw = await db.execute(
      sql`select content from conversation_message where tenant_id = ${tenantId}`,
    );
    const stored = (raw.rows[0] as { content: string }).content;
    expect(stored.startsWith('v1:')).toBe(true);
    expect(stored).not.toContain('CPF');
  });

  it('corte por orçamento mantém as mais recentes e começa numa pergunta', async () => {
    const { tenantId, agentId } = await newAgent();
    for (let i = 1; i <= 5; i++) await service.append(tenantId, agentId, 'corte', turn(i));

    // Cada mensagem curta custa ~7 tokens; 25 cabe ~3 mensagens: o par 5 e, no máximo, a resposta
    // 4 solta, que é descartada para não abrir com uma resposta sem pergunta.
    const loaded = await service.load(tenantId, agentId, 'corte', 25);
    expect(loaded.map((m) => m.content)).toEqual(['pergunta 5', 'resposta 5']);
  });

  it('orçamento menor que a última mensagem: histórico vazio', async () => {
    const { tenantId, agentId } = await newAgent();
    await service.append(tenantId, agentId, 'curto', turn(1));
    expect(await service.load(tenantId, agentId, 'curto', 1)).toEqual([]);
  });

  describe('retenção', () => {
    const now = new Date('2026-12-04T12:00:00Z');
    const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

    async function insertAt(tenantId: string, agentId: string, createdAt: Date, content: string) {
      await db
        .insert(conversationMessage)
        .values({ tenantId, agentId, dialogKey: 'ret', role: 'USER', content, createdAt });
    }

    it('apaga a de 91 dias e mantém a de 89', async () => {
      const { tenantId, agentId } = await newAgent();
      await insertAt(tenantId, agentId, daysAgo(91), 'velha');
      await insertAt(tenantId, agentId, daysAgo(89), 'recente');

      await job.purge(now);

      const left = await db
        .select()
        .from(conversationMessage)
        .where(eq(conversationMessage.tenantId, tenantId));
      expect(left.map((m) => m.content)).toEqual(['recente']);
    });

    it('apaga também o resultado de ferramenta (TOOL) vencido', async () => {
      const { tenantId, agentId } = await newAgent();
      await db.insert(conversationMessage).values([
        {
          tenantId,
          agentId,
          dialogKey: 'ret',
          role: 'TOOL',
          content: 'consultar_cliente' + String.fromCharCode(10) + '{"cliente":"velho"}',
          createdAt: daysAgo(91),
        },
        {
          tenantId,
          agentId,
          dialogKey: 'ret',
          role: 'TOOL',
          content: 'consultar_cliente' + String.fromCharCode(10) + '{"cliente":"novo"}',
          createdAt: daysAgo(10),
        },
      ]);

      await job.purge(now);

      const left = await db
        .select()
        .from(conversationMessage)
        .where(eq(conversationMessage.tenantId, tenantId));
      expect(left.map((m) => m.content)).toEqual([
        'consultar_cliente' + String.fromCharCode(10) + '{"cliente":"novo"}',
      ]);
    });

    it('lote grande é apagado em lotes e não deixa vencidas para trás', async () => {
      const { tenantId, agentId } = await newAgent();
      await db.insert(conversationMessage).values(
        Array.from({ length: 2300 }, (_, i) => ({
          tenantId,
          agentId,
          dialogKey: 'grande',
          role: 'USER' as const,
          content: `m${i}`,
          createdAt: daysAgo(100),
        })),
      );
      await insertAt(tenantId, agentId, daysAgo(1), 'fica');

      const deleted = await job.purge(now);

      expect(deleted).toBe(2300);
      const left = await db
        .select()
        .from(conversationMessage)
        .where(eq(conversationMessage.tenantId, tenantId));
      expect(left).toHaveLength(1);
    });
  });
});
