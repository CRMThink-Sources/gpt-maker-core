import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { and, eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { ZodValidationPipe } from 'nestjs-zod';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENV } from '../../src/config/config.module';
import type { Env } from '../../src/config/env';
import { ChatsController } from '../../src/modules/chats/chats.controller';
import { ChatsRepository } from '../../src/modules/chats/chats.repository';
import { ChatsService } from '../../src/modules/chats/chats.service';
import { CallPayloadRepository } from '../../src/modules/engine/call-payload.repository';
import { EngineFailureRepository } from '../../src/modules/engine/engine-failure.repository';
import { ResponseTraceRepository } from '../../src/modules/engine/response-trace.repository';
import { buildTraceBlobs } from '../../src/modules/engine/response-trace';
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
  engineUsage,
  conversationMessage,
  dialogState,
  engineResponseTrace,
  tenant,
  training,
} = schema;

/** O token do teste é só o id da instalação e o papel: o verificador falso devolve as claims. */
const bearer = (installationId: number, role: 'admin' | 'user' | 'granted' = 'admin') =>
  `Bearer ${installationId}:${role}`;

describe('portal: conversas do agente e rastro da resposta (rotas HTTP)', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let app: INestApplication;
  let nextInstallation = 7000;

  const unique = () => randomBytes(4).toString('hex');
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });

    const moduleRef = await Test.createTestingModule({
      controllers: [ChatsController],
      providers: [
        ChatsService,
        ChatsRepository,
        ResponseTraceRepository,
        EngineFailureRepository,
        CallPayloadRepository,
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
        { provide: ENV, useValue: { ENGINE_HISTORY_RETENTION_DAYS: 90 } as Env },
        { provide: DB, useValue: db },
        { provide: APP_PIPE, useClass: ZodValidationPipe },
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use(contextMiddleware);
    await app.init();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await postgres?.stop();
  });

  /** Portal com um agente, sem mensagens. `provider` define o motor (interno ou GPTMaker). */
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
    const [a] = await db
      .insert(agent)
      .values({
        tenantId: t!.id,
        gptmakerAgentId: provider === 'openrouter' ? null : `gm-${code}`,
        name: 'Bruna',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId: model!.id,
        webhookTokenHash: code,
      })
      .returning();
    return { tenantId: t!.id, agentId: a!.id, installationId, modelId: model!.id };
  }

  type Portal = Awaited<ReturnType<typeof newPortal>>;

  /** Uma troca: pergunta do cliente e resposta do agente, com rastro opcional. */
  async function converse(
    portal: Portal,
    dialogId: string,
    at: Date,
    withTrace?: { knowledge: object[]; tools: object[] },
  ) {
    const dialogKey = `${portal.tenantId}:${dialogId}`;
    const base = { tenantId: portal.tenantId, agentId: portal.agentId, dialogKey };
    await db.insert(conversationMessage).values({
      ...base,
      role: 'USER',
      content: `pergunta em ${dialogId}`,
      createdAt: at,
    });
    const [answer] = await db
      .insert(conversationMessage)
      .values({
        ...base,
        role: 'ASSISTANT',
        content: `resposta em ${dialogId}`,
        createdAt: new Date(at.getTime() + 1000),
      })
      .returning();
    if (withTrace) {
      const usageKey = `m-${unique()}`;
      // O uso da resposta existe, mas o portal nunca o recebe (spec agent-admin-view).
      await db.insert(engineUsage).values({
        tenantId: portal.tenantId,
        agentId: portal.agentId,
        modelId: portal.modelId,
        messageId: usageKey,
        promptTokens: 4651,
        completionTokens: 150,
        estimatedCostUsd: '0.00054',
      });
      await db.insert(engineResponseTrace).values({
        ...base,
        assistantMessageId: answer!.id,
        messageId: usageKey,
        ...buildTraceBlobs(withTrace.knowledge as never, withTrace.tools as never, {
          system: 'prompt sigiloso do comportamento',
          model: 'openai/modelo',
          maxTokens: 500,
          historyMessages: 1,
          tools: ['consultar'],
        }),
      });
    }
    return answer!;
  }

  const get = (portal: Portal, path: string, role: 'admin' | 'user' | 'granted' = 'admin') =>
    http()
      .get(`/app/agents/${portal.agentId}/chats${path}`)
      .set('Authorization', bearer(portal.installationId, role));

  describe('lista de conversas', () => {
    it('mostra os diálogos reais da mais recente para a mais antiga, com nome e contagem, sem texto', async () => {
      const portal = await newPortal();
      await converse(portal, 'chat1', new Date('2026-12-01T10:00:00Z'));
      await converse(portal, 'chat2', new Date('2026-12-05T10:00:00Z'));
      await db.insert(dialogState).values({
        tenantId: portal.tenantId,
        agentId: portal.agentId,
        dialogId: 'chat2',
        contactName: 'Maria Souza',
      });

      const res = await get(portal, '').expect(200);

      expect(res.body).toMatchObject({ supported: true, retentionDays: 90, nextCursor: null });
      expect(res.body.items).toEqual([
        {
          dialogId: 'chat2',
          contactName: 'Maria Souza',
          lastMessageAt: '2026-12-05T10:00:01.000Z',
          messageCount: 2,
        },
        {
          dialogId: 'chat1',
          contactName: null,
          lastMessageAt: '2026-12-01T10:00:01.000Z',
          messageCount: 2,
        },
      ]);
      expect(JSON.stringify(res.body)).not.toContain('pergunta em');
    });

    it('o chat de teste e o papel TOOL ficam fora da lista e da contagem', async () => {
      const portal = await newPortal();
      await converse(portal, 'chat1', new Date('2026-12-01T10:00:00Z'));
      await converse(portal, 't-0123456789', new Date('2026-12-06T10:00:00Z'));
      await db.insert(conversationMessage).values({
        tenantId: portal.tenantId,
        agentId: portal.agentId,
        dialogKey: `${portal.tenantId}:chat1`,
        role: 'TOOL',
        content: 'consultar_cliente\n{"cliente":"x"}',
        createdAt: new Date('2026-12-02T10:00:00Z'),
      });

      const res = await get(portal, '').expect(200);

      expect(res.body.items.map((d: { dialogId: string }) => d.dialogId)).toEqual(['chat1']);
      expect(res.body.items[0].messageCount).toBe(2);
    });

    it('pagina por cursor sem repetir nem pular diálogos', async () => {
      const portal = await newPortal();
      for (let i = 1; i <= 5; i++) {
        await converse(portal, `chat${i}`, new Date(`2026-12-0${i}T10:00:00Z`));
      }

      const first = await get(portal, '?limit=2').expect(200);
      const second = await get(portal, `?limit=2&cursor=${first.body.nextCursor}`).expect(200);
      const third = await get(portal, `?limit=2&cursor=${second.body.nextCursor}`).expect(200);

      const ids = [first, second, third].flatMap((r) =>
        r.body.items.map((d: { dialogId: string }) => d.dialogId),
      );
      expect(ids).toEqual(['chat5', 'chat4', 'chat3', 'chat2', 'chat1']);
      expect(third.body.nextCursor).toBeNull();
    });

    it('agente sem conversas: lista vazia com a retenção, não erro', async () => {
      const portal = await newPortal();

      const res = await get(portal, '').expect(200);

      expect(res.body).toEqual({ supported: true, retentionDays: 90, items: [], nextCursor: null });
    });

    it('agente do GPTMaker: informa que não há conversas guardadas aqui', async () => {
      const portal = await newPortal('gptmaker');

      const res = await get(portal, '').expect(200);

      expect(res.body).toMatchObject({ supported: false, items: [] });
    });
  });

  describe('mensagens da conversa', () => {
    it('entrega em ordem cronológica, com o papel e a marca de rastro só na resposta que tem', async () => {
      const portal = await newPortal();
      await converse(portal, 'chat1', new Date('2026-12-01T10:00:00Z'));
      await converse(portal, 'chat1', new Date('2026-12-01T11:00:00Z'), {
        knowledge: [],
        tools: [],
      });
      await db.insert(dialogState).values({
        tenantId: portal.tenantId,
        agentId: portal.agentId,
        dialogId: 'chat1',
        contactName: 'Maria Souza',
      });

      const res = await get(portal, '/chat1/messages').expect(200);

      expect(res.body).toMatchObject({
        dialogId: 'chat1',
        contactName: 'Maria Souza',
        nextCursor: null,
      });
      expect(
        res.body.items.map((m: { role: string; hasTrace: boolean }) => [m.role, m.hasTrace]),
      ).toEqual([
        ['CUSTOMER', false],
        ['AGENT', false],
        ['CUSTOMER', false],
        ['AGENT', true],
      ]);
    });

    it('pagina para trás sem perder mensagens e mantém a ordem dentro da página', async () => {
      const portal = await newPortal();
      for (let h = 1; h <= 3; h++) {
        await converse(portal, 'chat1', new Date(`2026-12-01T0${h}:00:00Z`));
      }

      const latest = await get(portal, '/chat1/messages?limit=4').expect(200);
      const older = await get(
        portal,
        `/chat1/messages?limit=4&cursor=${latest.body.nextCursor}`,
      ).expect(200);

      const texts = (r: { body: { items: { content: string }[] } }) =>
        r.body.items.map((m) => m.content);
      expect(texts(latest)).toEqual([
        'pergunta em chat1',
        'resposta em chat1',
        'pergunta em chat1',
        'resposta em chat1',
      ]);
      expect(older.body.items).toHaveLength(2);
      expect(older.body.nextCursor).toBeNull();
    });

    it('diálogo que não existe, o de teste e o de outro tenant respondem 404', async () => {
      const mine = await newPortal();
      const other = await newPortal();
      await converse(other, 'chat-do-outro', new Date('2026-12-01T10:00:00Z'));
      await converse(mine, 't-0123456789', new Date('2026-12-01T10:00:00Z'));

      await get(mine, '/chat-que-nao-existe/messages').expect(404);
      await get(mine, '/t-0123456789/messages').expect(404);
      // O mesmo dialogId existe, mas no tenant do outro: aqui não existe.
      await get(mine, '/chat-do-outro/messages').expect(404);
    });
  });

  describe('rastro de uma resposta', () => {
    it('devolve trechos com nome do treinamento e a ferramenta com argumentos e retorno', async () => {
      const portal = await newPortal();
      const [text] = await db
        .insert(training)
        .values({
          tenantId: portal.tenantId,
          agentId: portal.agentId,
          type: 'TEXT',
          content: 'Horário de atendimento: segunda a sexta',
        })
        .returning();
      const answer = await converse(portal, 'chat1', new Date('2026-12-01T10:00:00Z'), {
        knowledge: [{ trainingId: text!.id, distance: 0.12, content: 'Horário: 9h às 18h' }],
        tools: [
          {
            kind: 'bitrix',
            name: 'registrar_qualificacao_604da7',
            outcome: 'ok',
            durationMs: 1057,
            args: '{"porte":"médio"}',
            output: 'Feito: comentário registrado no CRM.',
            detail: '[{"type":"TIMELINE_COMMENT","ok":true,"result":{"commentId":540432}}]',
          },
        ],
      });

      const res = await get(portal, `/chat1/messages/${answer.id}/trace`).expect(200);

      expect(res.body).toMatchObject({ messageId: answer.id, recorded: true });
      // O prompt enviado é só do backoffice (spec agent-admin-view, design D5).
      expect(res.body).not.toHaveProperty('prompt');
      expect(JSON.stringify(res.body)).not.toContain('prompt sigiloso');
      // Nem o consumo: tokens, custo e modelo expõem a margem.
      expect(res.body).not.toHaveProperty('usage');
      expect(JSON.stringify(res.body)).not.toMatch(/4651|0\.00054|openai\/m-/);
      expect(res.body.knowledge).toEqual([
        {
          trainingId: text!.id,
          trainingName: 'Horário de atendimento: segunda a sexta',
          removed: false,
          distance: 0.12,
          content: 'Horário: 9h às 18h',
          truncated: false,
        },
      ]);
      expect(res.body.tools[0]).toMatchObject({
        kind: 'bitrix',
        name: 'registrar_qualificacao_604da7',
        outcome: 'ok',
        args: '{"porte":"médio"}',
      });
      expect(res.body.tools[0].detail).toContain('540432');
    });

    it('treinamento apagado depois aparece como removido e mantém o trecho gravado', async () => {
      const portal = await newPortal();
      const [text] = await db
        .insert(training)
        .values({
          tenantId: portal.tenantId,
          agentId: portal.agentId,
          type: 'TEXT',
          content: 'Texto antigo',
          deletedAt: new Date(),
        })
        .returning();
      const answer = await converse(portal, 'chat1', new Date('2026-12-01T10:00:00Z'), {
        knowledge: [{ trainingId: text!.id, distance: 0.3, content: 'trecho usado na época' }],
        tools: [],
      });

      const res = await get(portal, `/chat1/messages/${answer.id}/trace`).expect(200);

      expect(res.body.knowledge[0]).toMatchObject({
        trainingName: null,
        removed: true,
        content: 'trecho usado na época',
      });
    });

    it('resposta sem rastro gravado: recorded falso; rastro vazio: recorded verdadeiro', async () => {
      const portal = await newPortal();
      const old = await converse(portal, 'chat1', new Date('2026-12-01T10:00:00Z'));
      const empty = await converse(portal, 'chat1', new Date('2026-12-01T11:00:00Z'), {
        knowledge: [],
        tools: [],
      });

      const a = await get(portal, `/chat1/messages/${old.id}/trace`).expect(200);
      const b = await get(portal, `/chat1/messages/${empty.id}/trace`).expect(200);

      expect(a.body).toEqual({
        messageId: old.id,
        recorded: false,
        knowledge: [],
        tools: [],
        lookup: null,
      });
      expect(b.body).toEqual({
        messageId: empty.id,
        recorded: true,
        knowledge: [],
        tools: [],
        lookup: null,
      });
    });

    it('mensagem de outro tenant, de outro diálogo ou do cliente responde 404', async () => {
      const mine = await newPortal();
      const other = await newPortal();
      const theirs = await converse(other, 'chat1', new Date('2026-12-01T10:00:00Z'), {
        knowledge: [],
        tools: [],
      });
      const answer = await converse(mine, 'chat1', new Date('2026-12-01T10:00:00Z'), {
        knowledge: [],
        tools: [],
      });
      const [question] = await db
        .select()
        .from(conversationMessage)
        // A pergunta do cliente do próprio diálogo não tem rastro.
        .where(
          and(
            eq(conversationMessage.tenantId, mine.tenantId),
            eq(conversationMessage.role, 'USER'),
          ),
        );

      await get(mine, `/chat1/messages/${theirs.id}/trace`).expect(404);
      await get(mine, `/chat-outro/messages/${answer.id}/trace`).expect(404);
      await get(mine, `/chat1/messages/${question!.id}/trace`).expect(404);
      await get(mine, `/chat1/messages/${randomUUID()}/trace`).expect(404);
      await get(mine, '/chat1/messages/nao-e-uuid/trace').expect(404);
    });
  });

  describe('acesso', () => {
    it('agente de outro tenant, inexistente ou com id inválido responde 404', async () => {
      const mine = await newPortal();
      const other = await newPortal();

      await http()
        .get(`/app/agents/${other.agentId}/chats`)
        .set('Authorization', bearer(mine.installationId))
        .expect(404);
      await http()
        .get(`/app/agents/${randomUUID()}/chats`)
        .set('Authorization', bearer(mine.installationId))
        .expect(404);
      await http()
        .get('/app/agents/nao-e-uuid/chats')
        .set('Authorization', bearer(mine.installationId))
        .expect(404);
    });

    it('sem sessão responde 401 e sem permissão de gestão responde 403, sem expor nenhum dado', async () => {
      const portal = await newPortal();
      const answer = await converse(portal, 'chat1', new Date('2026-12-01T10:00:00Z'), {
        knowledge: [],
        tools: [],
      });
      const paths = ['', '/chat1/messages', `/chat1/messages/${answer.id}/trace`];

      for (const path of paths) {
        await http().get(`/app/agents/${portal.agentId}/chats${path}`).expect(401);
        const denied = await get(portal, path, 'user').expect(403);
        expect(JSON.stringify(denied.body)).not.toContain('chat1');
      }
    });

    it('usuário autorizado pelo administrador (permissão de gestão) também lê', async () => {
      const portal = await newPortal();
      await converse(portal, 'chat1', new Date('2026-12-01T10:00:00Z'));
      await db.insert(appUserPermission).values({
        tenantId: portal.tenantId,
        bitrixUserId: `${portal.installationId}-granted`,
        grantedBy: 'admin',
      });

      await get(portal, '', 'granted').expect(200);
    });

    it('só leitura: escrever nas rotas de conversas não existe', async () => {
      const portal = await newPortal();

      for (const method of ['post', 'put', 'patch', 'delete'] as const) {
        const res = await http()
          [method](`/app/agents/${portal.agentId}/chats`)
          .set('Authorization', bearer(portal.installationId))
          .send({});
        expect(res.status).toBe(404);
      }
    });
  });
});
