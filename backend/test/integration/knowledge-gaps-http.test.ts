import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq, sql } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { ZodValidationPipe } from 'nestjs-zod';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENV } from '../../src/config/config.module';
import type { Env } from '../../src/config/env';
import { KnowledgeGapsRetentionJob } from '../../src/modules/knowledge-gaps/knowledge-gaps-retention.job';
import { KnowledgeGapsController } from '../../src/modules/knowledge-gaps/knowledge-gaps.controller';
import { KnowledgeGapsRepository } from '../../src/modules/knowledge-gaps/knowledge-gaps.repository';
import { KnowledgeGapsService } from '../../src/modules/knowledge-gaps/knowledge-gaps.service';
import { AppSessionGuard } from '../../src/modules/tenancy/app-session.guard';
import { PermissionService } from '../../src/modules/tenancy/permission.service';
import { TenantService } from '../../src/modules/tenancy/tenant.service';
import { contextMiddleware } from '../../src/shared/context/context.middleware';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { DB } from '../../src/shared/database/database.module';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { ApiExceptionFilter } from '../../src/shared/http/api-exception.filter';
import { SESSION_VERIFIER } from '../../src/shared/platform/session-verifier';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const {
  agent,
  aiModel,
  appUserPermission,
  conversationMessage,
  tenant,
  training,
  unansweredQuestion,
} = schema;

type Role = 'admin' | 'user' | 'granted';
const bearer = (installationId: number, role: Role = 'admin') => `Bearer ${installationId}:${role}`;

const MANAUS = 'Vocês entregam em Manaus?';

describe('portal: lacunas do agente (rotas HTTP e banco)', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let app: INestApplication;
  let service: KnowledgeGapsService;
  let repository: KnowledgeGapsRepository;
  let nextInstallation = 9000;

  const unique = () => randomBytes(4).toString('hex');
  const http = () => request(app.getHttpServer());
  const env = {
    DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    ENGINE_GAP_TOOL_ENABLED: true,
    ENGINE_HISTORY_RETENTION_DAYS: 90,
  } as Env;

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });

    const moduleRef = await Test.createTestingModule({
      controllers: [KnowledgeGapsController],
      providers: [
        KnowledgeGapsService,
        KnowledgeGapsRepository,
        TenantService,
        PermissionService,
        AppSessionGuard,
        {
          provide: SESSION_VERIFIER,
          useValue: async (token: string) => {
            const [installationId, role] = token.split(':');
            if (!installationId || !role) throw new Error('token inválido');
            return {
              installationId: Number(installationId),
              sub: `${installationId}-${role}`,
              name: `Usuário ${role}`,
              isAdmin: role === 'admin',
            };
          },
        },
        { provide: ENV, useValue: env },
        { provide: DB, useValue: db },
        { provide: APP_PIPE, useClass: ZodValidationPipe },
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(contextMiddleware);
    await app.init();
    service = moduleRef.get(KnowledgeGapsService);
    repository = moduleRef.get(KnowledgeGapsRepository);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await postgres?.stop();
  });

  async function newModel(provider: 'openrouter' | 'gptmaker') {
    const code = unique();
    const [model] = await db
      .insert(aiModel)
      .values({
        code: `M_${code}`,
        displayName: 'Modelo',
        creditsPerResponse: 1,
        provider,
        ...(provider === 'openrouter'
          ? {
              openrouterModelId: `openai/m-${code}`,
              pricePromptUsd: '0.0000004',
              priceCompletionUsd: '0.0000016',
              priceSnapshotAt: new Date(),
              contextLength: 128_000,
            }
          : {}),
      })
      .returning();
    return model!;
  }

  async function newAgent(tenantId: string, modelId: string, provider: string) {
    const code = unique();
    const [a] = await db
      .insert(agent)
      .values({
        tenantId,
        gptmakerAgentId: provider === 'openrouter' ? null : `gm-${code}`,
        name: 'Bruna',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId,
        webhookTokenHash: code,
      })
      .returning();
    return a!;
  }

  /** Portal com um agente de motor interno (ou do GPTMaker). */
  async function newPortal(provider: 'openrouter' | 'gptmaker' = 'openrouter') {
    const code = unique();
    const installationId = nextInstallation++;
    const [t] = await db
      .insert(tenant)
      .values({
        installationId: String(installationId),
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
      })
      .returning();
    const model = await newModel(provider);
    const a = await newAgent(t!.id, model.id, provider);
    return { tenantId: t!.id, agentId: a.id, installationId, modelId: model.id, provider };
  }
  type Portal = Awaited<ReturnType<typeof newPortal>>;

  const record = (
    portal: Portal,
    over: Partial<Parameters<KnowledgeGapsService['record']>[0]> = {},
  ) =>
    service.record({
      tenantId: portal.tenantId,
      agentId: portal.agentId,
      dialogId: 'chat1',
      messageId: randomUUID(),
      questions: [MANAUS],
      reason: 'SEM_CONTEUDO',
      ...over,
    });

  const rows = (portal: Portal) =>
    db.select().from(unansweredQuestion).where(eq(unansweredQuestion.agentId, portal.agentId));

  const get = (portal: Portal, query = '', role: Role = 'admin') =>
    http()
      .get(`/app/agents/${portal.agentId}/lacunas${query}`)
      .set('Authorization', bearer(portal.installationId, role));
  const act = (portal: Portal, id: string, action: string, body?: object, role: Role = 'admin') =>
    http()
      .post(`/app/agents/${portal.agentId}/lacunas/${id}/${action}`)
      .set('Authorization', bearer(portal.installationId, role))
      .send(body ?? {});

  async function newTraining(portal: Portal, over: Partial<typeof training.$inferInsert> = {}) {
    const [row] = await db
      .insert(training)
      .values({
        tenantId: portal.tenantId,
        agentId: portal.agentId,
        type: 'TEXT',
        content: 'Entregamos em todo o Brasil.',
        ...over,
      })
      .returning();
    return row!;
  }

  describe('gravação', () => {
    it('a mesma pergunta no mesmo diálogo vira uma lacuna só, e o estado não volta a pendente', async () => {
      const portal = await newPortal();
      await record(portal);
      const [first] = await rows(portal);
      await act(portal, first!.id, 'ignorar').expect(201);

      await record(portal, { questions: ['voces entregam em MANAUS'] });

      const all = await rows(portal);
      expect(all).toHaveLength(1);
      expect(all[0]!.state).toBe('IGNORADA');
      expect(all[0]!.lastSeenAt.getTime()).toBeGreaterThanOrEqual(first!.lastSeenAt.getTime());
    });

    it('a mesma pergunta em outro diálogo cria outra lacuna', async () => {
      const portal = await newPortal();
      await record(portal, { dialogId: 'chat1' });
      await record(portal, { dialogId: 'chat2' });

      expect(await rows(portal)).toHaveLength(2);
    });

    it('duas gravações simultâneas da mesma pergunta não duplicam', async () => {
      const portal = await newPortal();

      await Promise.all(Array.from({ length: 5 }, () => record(portal)));

      expect(await rows(portal)).toHaveLength(1);
    });

    it('a pergunta fica cifrada no banco e a chave não leva o texto', async () => {
      const portal = await newPortal();
      await record(portal);

      const raw = await db.execute(
        sql`select question, question_key from unanswered_question where agent_id = ${portal.agentId}`,
      );
      const [row] = raw.rows as Array<{ question: string; question_key: string }>;
      expect(row!.question.startsWith('v1:')).toBe(true);
      expect(row!.question).not.toContain('Manaus');
      expect(row!.question_key.toLowerCase()).not.toContain('manaus');
    });
  });

  describe('lista', () => {
    it('abre em pendentes, da última ocorrência mais recente para a mais antiga, com o contador', async () => {
      const portal = await newPortal();
      await record(portal, { dialogId: 'chat1', questions: ['Primeira pergunta?'] });
      await record(portal, { dialogId: 'chat2', questions: ['Segunda pergunta?'] });
      const [older] = await db
        .select()
        .from(unansweredQuestion)
        .where(eq(unansweredQuestion.dialogId, 'chat1'));
      await db
        .update(unansweredQuestion)
        .set({ lastSeenAt: new Date('2026-12-01T10:00:00Z') })
        .where(eq(unansweredQuestion.id, older!.id));

      const res = await get(portal).expect(200);

      expect(res.body).toMatchObject({ recording: 'ACTIVE', pendingCount: 2, nextCursor: null });
      expect(res.body.items.map((i: { question: string }) => i.question)).toEqual([
        'Segunda pergunta?',
        'Primeira pergunta?',
      ]);
    });

    it('pagina por cursor sem repetir nem pular', async () => {
      const portal = await newPortal();
      for (const n of [1, 2, 3]) await record(portal, { dialogId: `c${n}`, questions: [`P${n}?`] });

      const first = await get(portal, '?limit=2').expect(200);
      expect(first.body.items).toHaveLength(2);
      expect(first.body.nextCursor).not.toBeNull();
      const second = await get(
        portal,
        `?limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`,
      ).expect(200);

      const ids = [...first.body.items, ...second.body.items].map((i: { id: string }) => i.id);
      expect(new Set(ids).size).toBe(3);
      expect(second.body.nextCursor).toBeNull();
    });

    it('filtra por estado e o contador não depende do filtro', async () => {
      const portal = await newPortal();
      await record(portal, { dialogId: 'c1', questions: ['A?'] });
      await record(portal, { dialogId: 'c2', questions: ['B?'] });
      const [a] = await rows(portal);
      await act(portal, a!.id, 'ignorar').expect(201);

      const ignored = await get(portal, '?state=IGNORADA').expect(200);
      expect(ignored.body.items).toHaveLength(1);
      expect(ignored.body.pendingCount).toBe(1);
      const all = await get(portal, '?state=TODAS').expect(200);
      expect(all.body.items).toHaveLength(2);
    });

    it('busca por trecho da pergunta ignorando acento e caixa', async () => {
      const portal = await newPortal();
      await record(portal, { dialogId: 'c1', questions: [MANAUS] });
      await record(portal, { dialogId: 'c2', questions: ['Aceita boleto?'] });

      const res = await get(portal, '?q=VOCES%20entregam').expect(200);

      expect(res.body.items.map((i: { question: string }) => i.question)).toEqual([MANAUS]);
      expect(res.body.searchCapped).toBe(false);
    });

    it('"Ver conversa" só existe enquanto o histórico do diálogo existe', async () => {
      const portal = await newPortal();
      await record(portal, { dialogId: 'com-historico', questions: ['A?'] });
      await record(portal, { dialogId: 'sem-historico', questions: ['B?'] });
      await db.insert(conversationMessage).values({
        tenantId: portal.tenantId,
        agentId: portal.agentId,
        dialogKey: `${portal.tenantId}:com-historico`,
        role: 'USER',
        content: 'oi',
      });

      const res = await get(portal).expect(200);

      const byDialog = Object.fromEntries(
        res.body.items.map((i: { dialogId: string; dialogAvailable: boolean }) => [
          i.dialogId,
          i.dialogAvailable,
        ]),
      );
      expect(byDialog).toEqual({ 'com-historico': true, 'sem-historico': false });
    });

    it('agente sem lacunas devolve lista vazia', async () => {
      const portal = await newPortal();

      const res = await get(portal).expect(200);

      expect(res.body).toMatchObject({ items: [], pendingCount: 0, nextCursor: null });
    });

    it('avisa quando o modelo está gravado como sem ferramentas', async () => {
      const portal = await newPortal();
      await db.update(aiModel).set({ supportsTools: false }).where(eq(aiModel.id, portal.modelId));

      const res = await get(portal).expect(200);

      expect(res.body.recording).toBe('MODEL_WITHOUT_TOOLS');
    });
  });

  describe('ignorar, reabrir e resolver', () => {
    it('ignora e reabre', async () => {
      const portal = await newPortal();
      await record(portal);
      const [gap] = await rows(portal);

      expect((await act(portal, gap!.id, 'ignorar').expect(201)).body.state).toBe('IGNORADA');
      expect((await get(portal).expect(200)).body.pendingCount).toBe(0);
      expect((await act(portal, gap!.id, 'reabrir').expect(201)).body.state).toBe('PENDENTE');
    });

    it('resolve ligando ao treinamento de texto e o atalho some se o treinamento for removido', async () => {
      const portal = await newPortal();
      await record(portal);
      const [gap] = await rows(portal);
      const tr = await newTraining(portal);

      const res = await act(portal, gap!.id, 'resolver', { trainingId: tr.id }).expect(201);
      expect(res.body).toMatchObject({ state: 'RESOLVIDA', trainingId: tr.id });
      expect(res.body.resolvedAt).not.toBeNull();

      await db.update(training).set({ deletedAt: new Date() }).where(eq(training.id, tr.id));
      const after = await get(portal, '?state=RESOLVIDA').expect(200);
      expect(after.body.items[0]).toMatchObject({ state: 'RESOLVIDA', trainingId: null });
    });

    it('resolver de novo com o mesmo treinamento é idempotente; com outro responde 409', async () => {
      const portal = await newPortal();
      await record(portal);
      const [gap] = await rows(portal);
      const tr = await newTraining(portal);
      const other = await newTraining(portal);
      await act(portal, gap!.id, 'resolver', { trainingId: tr.id }).expect(201);

      await act(portal, gap!.id, 'resolver', { trainingId: tr.id }).expect(201);
      await act(portal, gap!.id, 'resolver', { trainingId: other.id }).expect(409);
      await act(portal, gap!.id, 'ignorar').expect(409);
    });

    it('treinamento removido, que não é de texto ou de outro agente responde 404 e a lacuna segue pendente', async () => {
      const portal = await newPortal();
      await record(portal);
      const [gap] = await rows(portal);
      const removed = await newTraining(portal, { deletedAt: new Date() });
      const site = await newTraining(portal, {
        type: 'WEBSITE',
        content: null,
        url: 'https://x.com',
      });
      const otherAgent = await newAgent(portal.tenantId, portal.modelId, 'openrouter');
      const [foreign] = await db
        .insert(training)
        .values({
          tenantId: portal.tenantId,
          agentId: otherAgent.id,
          type: 'TEXT',
          content: 'de outro agente',
        })
        .returning();

      for (const trainingId of [removed.id, site.id, foreign!.id, randomUUID()]) {
        await act(portal, gap!.id, 'resolver', { trainingId }).expect(404);
      }
      expect((await rows(portal))[0]!.state).toBe('PENDENTE');
    });

    it('exige o id do treinamento', async () => {
      const portal = await newPortal();
      await record(portal);
      const [gap] = await rows(portal);

      await act(portal, gap!.id, 'resolver', {}).expect(400);
    });
  });

  describe('isolamento', () => {
    it('agente de outro tenant e agente de motor GPTMaker respondem 404 em todas as rotas', async () => {
      const mine = await newPortal();
      const theirs = await newPortal();
      await record(theirs);
      const [theirGap] = await rows(theirs);
      const gptmaker = await newPortal('gptmaker');

      await http()
        .get(`/app/agents/${theirs.agentId}/lacunas`)
        .set('Authorization', bearer(mine.installationId))
        .expect(404);
      await http()
        .post(`/app/agents/${theirs.agentId}/lacunas/${theirGap!.id}/ignorar`)
        .set('Authorization', bearer(mine.installationId))
        .expect(404);
      await get(gptmaker).expect(404);
    });

    it('lacuna de outro agente do mesmo tenant responde 404 e nada muda', async () => {
      const portal = await newPortal();
      const other = await newAgent(portal.tenantId, portal.modelId, 'openrouter');
      await service.record({
        tenantId: portal.tenantId,
        agentId: other.id,
        dialogId: 'chat1',
        messageId: randomUUID(),
        questions: [MANAUS],
        reason: 'SEM_CONTEUDO',
      });
      const [foreign] = await db
        .select()
        .from(unansweredQuestion)
        .where(eq(unansweredQuestion.agentId, other.id));

      await act(portal, foreign!.id, 'ignorar').expect(404);
      await act(portal, foreign!.id, 'resolver', { trainingId: randomUUID() }).expect(404);

      const [after] = await db
        .select()
        .from(unansweredQuestion)
        .where(eq(unansweredQuestion.id, foreign!.id));
      expect(after!.state).toBe('PENDENTE');
    });

    it('sem sessão responde 401 e sem permissão de gestão 403, sem expor a pergunta', async () => {
      const portal = await newPortal();
      await record(portal);
      const [gap] = await rows(portal);

      await http().get(`/app/agents/${portal.agentId}/lacunas`).expect(401);
      const denied = await get(portal, '', 'user').expect(403);
      expect(JSON.stringify(denied.body)).not.toContain('Manaus');
      await act(portal, gap!.id, 'ignorar', {}, 'user').expect(403);
      await act(portal, gap!.id, 'resolver', { trainingId: randomUUID() }, 'user').expect(403);
    });

    it('id que não é UUID responde 404, não erro do banco', async () => {
      const portal = await newPortal();

      await http()
        .get('/app/agents/nao-e-uuid/lacunas')
        .set('Authorization', bearer(portal.installationId))
        .expect(404);
      await act(portal, 'nao-e-uuid', 'ignorar').expect(404);
      await get(portal, '?cursor=lixo').expect(200);
    });

    it('usuário autorizado pelo administrador também lê', async () => {
      const portal = await newPortal();
      await db.insert(appUserPermission).values({
        tenantId: portal.tenantId,
        bitrixUserId: `${portal.installationId}-granted`,
        grantedBy: 'admin',
      });

      await get(portal, '', 'granted').expect(200);
    });
  });

  describe('retenção', () => {
    it('apaga as lacunas vencidas em qualquer estado e mantém as recentes', async () => {
      const portal = await newPortal();
      for (const [n, state] of [
        [1, 'PENDENTE'],
        [2, 'RESOLVIDA'],
        [3, 'IGNORADA'],
      ] as const) {
        await record(portal, { dialogId: `old${n}`, questions: [`Antiga ${n}?`] });
        await db
          .update(unansweredQuestion)
          .set({ state, createdAt: new Date('2026-01-01T00:00:00Z') })
          .where(eq(unansweredQuestion.dialogId, `old${n}`));
      }
      await record(portal, { dialogId: 'recent', questions: ['Recente?'] });
      const job = new KnowledgeGapsRetentionJob(repository, env, {} as never);

      await job.purge(new Date('2026-12-21T12:00:00Z'));

      const left = await rows(portal);
      expect(left.map((r) => r.dialogId)).toEqual(['recent']);
    });
  });
});
