import { randomBytes } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type Redis from 'ioredis';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../../src/config/env';
import { ConversationHistoryRepository } from '../../src/modules/engine/conversation-history.repository';
import { ConversationHistoryService } from '../../src/modules/engine/conversation-history.service';
import { ConversationRetentionJob } from '../../src/modules/engine/conversation-retention.job';
import { CallPayloadRepository } from '../../src/modules/engine/call-payload.repository';
import { EngineFailureRepository } from '../../src/modules/engine/engine-failure.repository';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import type { Database } from '../../src/shared/database/database.module';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, conversationMessage, dialogState, tenant } = schema;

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
      new EngineFailureRepository(db as unknown as Database),
      new CallPayloadRepository(db as unknown as Database),
      { ENGINE_HISTORY_RETENTION_DAYS: 90, ENGINE_CALL_PAYLOAD_RETENTION_DAYS: 7 } as Env,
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

  it('última mensagem do agente: a mais recente da sessão, isolada por tenant e agente', async () => {
    const a = await newAgent();
    const b = await newAgent();
    await service.append(a.tenantId, a.agentId, 'd1', turn(1));
    const marco = new Date();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await service.append(a.tenantId, a.agentId, 'd1', turn(2));
    await service.append(b.tenantId, b.agentId, 'd1', turn(9));

    expect(await service.lastAssistantMessage(a.tenantId, a.agentId, 'd1')).toBe('resposta 2');
    // Só a sessão atual: com a marca depois da primeira, a anterior não entra.
    expect(await service.lastAssistantMessage(a.tenantId, a.agentId, 'd1', marco)).toBe(
      'resposta 2',
    );
    expect(
      await service.lastAssistantMessage(
        a.tenantId,
        a.agentId,
        'd1',
        new Date(Date.now() + 60_000),
      ),
    ).toBeNull();
    // O de outro tenant com o mesmo diálogo nunca aparece, nem com o agente trocado.
    expect(await service.lastAssistantMessage(b.tenantId, b.agentId, 'd1')).toBe('resposta 9');
    expect(await service.lastAssistantMessage(a.tenantId, b.agentId, 'd1')).toBeNull();
    expect(await service.lastAssistantMessage(a.tenantId, a.agentId, 'outro')).toBeNull();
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

    it('conteúdo das chamadas ao modelo tem retenção própria de 7 dias e não toca no histórico', async () => {
      const { tenantId, agentId } = await newAgent();
      await insertAt(tenantId, agentId, daysAgo(10), 'mensagem de 10 dias');
      await db.insert(schema.engineCallPayload).values([
        {
          tenantId,
          agentId,
          messageId: 'velho',
          callIndex: 0,
          request: 'x',
          createdAt: daysAgo(8),
        },
        { tenantId, agentId, messageId: 'novo', callIndex: 0, request: 'x', createdAt: daysAgo(2) },
      ]);

      await job.purge(now);

      const payloads = await db
        .select()
        .from(schema.engineCallPayload)
        .where(eq(schema.engineCallPayload.tenantId, tenantId));
      expect(payloads.map((p) => p.messageId)).toEqual(['novo']);
      const messages = await db
        .select()
        .from(conversationMessage)
        .where(eq(conversationMessage.tenantId, tenantId));
      expect(messages).toHaveLength(1);
    });

    describe('nome do contato (spec agent-chats)', () => {
      const keyOf = (tenantId: string, dialogId: string) => `${tenantId}:${dialogId}`;
      const nameOf = async (tenantId: string, dialogId: string) => {
        const [row] = await db
          .select()
          .from(dialogState)
          .where(and(eq(dialogState.tenantId, tenantId), eq(dialogState.dialogId, dialogId)));
        return row;
      };

      it('some quando a retenção leva a última mensagem do diálogo e fica quando ainda há mensagem', async () => {
        const { tenantId, agentId } = await newAgent();
        const startedAt = new Date('2026-12-01T10:00:00Z');
        await db.insert(dialogState).values([
          {
            tenantId,
            agentId,
            dialogId: 'vencido',
            contactName: 'Maria Souza',
            humanActive: true,
            sessionStartedAt: startedAt,
          },
          { tenantId, agentId, dialogId: 'ativo', contactName: 'João Lima' },
        ]);
        await db.insert(conversationMessage).values([
          {
            tenantId,
            agentId,
            dialogKey: keyOf(tenantId, 'vencido'),
            role: 'USER',
            content: 'velha',
            createdAt: daysAgo(91),
          },
          {
            tenantId,
            agentId,
            dialogKey: keyOf(tenantId, 'ativo'),
            role: 'USER',
            content: 'velha',
            createdAt: daysAgo(91),
          },
          {
            tenantId,
            agentId,
            dialogKey: keyOf(tenantId, 'ativo'),
            role: 'USER',
            content: 'recente',
            createdAt: daysAgo(2),
          },
        ]);

        await job.purge(now);

        const expired = await nameOf(tenantId, 'vencido');
        expect(expired?.contactName).toBeNull();
        // O resto do estado do diálogo continua como estava.
        expect(expired?.humanActive).toBe(true);
        expect(expired?.sessionStartedAt?.toISOString()).toBe(startedAt.toISOString());
        expect((await nameOf(tenantId, 'ativo'))?.contactName).toBe('João Lima');
      });

      it('sem nada vencido o nome fica, e o de outro tenant com o mesmo diálogo não é afetado', async () => {
        const a = await newAgent();
        const b = await newAgent();
        for (const owner of [a, b]) {
          await db.insert(dialogState).values({
            tenantId: owner.tenantId,
            agentId: owner.agentId,
            dialogId: 'mesmo',
            contactName: 'Maria',
          });
        }
        await db.insert(conversationMessage).values({
          tenantId: b.tenantId,
          agentId: b.agentId,
          dialogKey: keyOf(b.tenantId, 'mesmo'),
          role: 'USER',
          content: 'recente',
          createdAt: daysAgo(1),
        });
        await db.insert(conversationMessage).values({
          tenantId: a.tenantId,
          agentId: a.agentId,
          dialogKey: keyOf(a.tenantId, 'mesmo'),
          role: 'USER',
          content: 'velha',
          createdAt: daysAgo(95),
        });

        await job.purge(now);

        expect((await nameOf(a.tenantId, 'mesmo'))?.contactName).toBeNull();
        expect((await nameOf(b.tenantId, 'mesmo'))?.contactName).toBe('Maria');
      });
    });
  });
});
