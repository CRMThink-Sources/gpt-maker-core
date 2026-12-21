import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { AgentResultsView, HandoffReasonCode } from '@gptmaker/contracts';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { ZodValidationPipe } from 'nestjs-zod';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ResultsController } from '../../src/modules/results/results.controller';
import { ResultsRepository } from '../../src/modules/results/results.repository';
import { ResultsService } from '../../src/modules/results/results.service';
import { AppSessionGuard } from '../../src/modules/tenancy/app-session.guard';
import { PermissionService } from '../../src/modules/tenancy/permission.service';
import { TenantService } from '../../src/modules/tenancy/tenant.service';
import { contextMiddleware } from '../../src/shared/context/context.middleware';
import { DB } from '../../src/shared/database/database.module';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { ApiExceptionFilter } from '../../src/shared/http/api-exception.filter';
import { SESSION_VERIFIER } from '../../src/shared/platform/session-verifier';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, handoffEvent, messageLog, tenant } = schema;

type Role = 'admin' | 'user';
const bearer = (installationId: number, role: Role = 'admin') => `Bearer ${installationId}:${role}`;

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

describe('portal: resultados do agente (rota HTTP e banco)', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let app: INestApplication;
  let nextInstallation = 9500;

  const unique = () => randomBytes(4).toString('hex');
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });

    const moduleRef = await Test.createTestingModule({
      controllers: [ResultsController],
      providers: [
        ResultsService,
        ResultsRepository,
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

  /** Portal com um agente (motor do GPTMaker por padrão: o painel serve aos dois motores). */
  async function newPortal(provider: 'openrouter' | 'gptmaker' = 'gptmaker') {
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
    return { tenantId: t!.id, agentId: a!.id, installationId };
  }
  type Portal = Awaited<ReturnType<typeof newPortal>>;

  const message = (
    portal: Portal,
    dialogId: string,
    direction: 'IN' | 'OUT',
    createdAt: Date,
    status:
      | 'RESPONDED'
      | 'SKIPPED_HUMAN'
      | 'SKIPPED_INACTIVE'
      | 'SKIPPED_OUT_OF_HOURS' = 'RESPONDED',
  ) =>
    db.insert(messageLog).values({
      tenantId: portal.tenantId,
      agentId: portal.agentId,
      dialogId,
      bitrixMessageId: unique(),
      direction,
      status,
      createdAt,
    });

  const handoff = (portal: Portal, dialogId: string, reason: HandoffReasonCode, createdAt: Date) =>
    db.insert(handoffEvent).values({
      tenantId: portal.tenantId,
      agentId: portal.agentId,
      dialogId,
      reason,
      ref: unique(),
      createdAt,
    });

  const get = (portal: Portal, query = '', role: Role = 'admin', agentId = portal.agentId) =>
    http()
      .get(`/app/agents/${agentId}/resultados${query}`)
      .set('Authorization', bearer(portal.installationId, role));

  const total = (heatmap: number[][]) => heatmap.flat().reduce((sum, value) => sum + value, 0);

  it('soma conversas, transferências, respostas e motivos; diálogo com 2 eventos conta 1', async () => {
    const portal = await newPortal();
    const recent = daysAgo(2);
    // chat1: respondido, sem transferência.
    await message(portal, 'chat1', 'IN', recent);
    await message(portal, 'chat1', 'OUT', recent);
    // chat2: respondido duas vezes e transferido duas vezes.
    await message(portal, 'chat2', 'IN', recent);
    await message(portal, 'chat2', 'OUT', recent);
    await message(portal, 'chat2', 'IN', recent);
    await message(portal, 'chat2', 'OUT', recent);
    await handoff(portal, 'chat2', 'INTENTION', recent);
    await handoff(portal, 'chat2', 'LIMIT', recent);
    // chat3: só com humano ativo (agente não atendeu): não conta como conversa, mas está no mapa.
    await message(portal, 'chat3', 'IN', recent, 'SKIPPED_HUMAN');
    // chat4: só transferência (fora do horário), sem mensagem registrada.
    await handoff(portal, 'chat4', 'OUT_OF_HOURS', recent);
    await handoff(portal, 'chat5', 'INTENTION', recent);
    await message(portal, 'chat5', 'IN', recent);

    const { body } = await get(portal, '?days=30').expect(200);
    const view = body as AgentResultsView;

    expect(view.days).toBe(30);
    expect(view.conversations).toBe(4);
    expect(view.handedOff).toBe(3);
    expect(view.withoutHandoff).toBe(1);
    expect(view.repliedMessages).toBe(3);
    expect(view.handoffsByReason).toEqual([
      { reason: 'INTENTION', count: 2 },
      expect.objectContaining({ count: 1 }),
      expect.objectContaining({ count: 1 }),
    ]);
    expect(view.handoffsByReason.map((r) => r.reason).sort()).toEqual([
      'INTENTION',
      'LIMIT',
      'OUT_OF_HOURS',
    ]);
    expect(view.timezone).toBe('America/Sao_Paulo');
    expect(view.trackingSince).not.toBeNull();
    expect(total(view.heatmap)).toBe(5);
    // Nada de texto de conversa nem id de diálogo na resposta.
    expect(JSON.stringify(body)).not.toContain('chat');
  });

  it('diálogo que o agente não atendeu (só SKIPPED_*) não é conversa, mas suas mensagens vão ao mapa', async () => {
    const portal = await newPortal();
    const recent = daysAgo(2);
    await message(portal, 'atendido', 'IN', recent);
    await message(portal, 'inativo', 'IN', recent, 'SKIPPED_INACTIVE');
    await message(portal, 'humano', 'IN', recent, 'SKIPPED_HUMAN');
    await message(portal, 'humano', 'IN', recent, 'SKIPPED_HUMAN');
    await message(portal, 'fora', 'IN', recent, 'SKIPPED_OUT_OF_HOURS');

    const view = (await get(portal, '?days=30').expect(200)).body as AgentResultsView;
    expect(view.conversations).toBe(1);
    expect(view.handedOff).toBe(0);
    expect(view.withoutHandoff).toBe(1);
    expect(total(view.heatmap)).toBe(5);
  });

  it('diálogo fora do horário que foi transferido conta como conversa', async () => {
    const portal = await newPortal();
    const recent = daysAgo(2);
    await message(portal, 'fora', 'IN', recent, 'SKIPPED_OUT_OF_HOURS');
    await handoff(portal, 'fora', 'OUT_OF_HOURS', recent);
    await message(portal, 'fora2', 'IN', recent, 'SKIPPED_OUT_OF_HOURS');

    const view = (await get(portal, '?days=30').expect(200)).body as AgentResultsView;
    expect(view.conversations).toBe(1);
    expect(view.handedOff).toBe(1);
    expect(view.withoutHandoff).toBe(0);
    expect(total(view.heatmap)).toBe(2);
  });

  it('respeita a janela: evento de 40 dias fica fora de 30 e entra em 90', async () => {
    const portal = await newPortal();
    const old = daysAgo(40);
    await message(portal, 'antigo', 'IN', old);
    await message(portal, 'antigo', 'OUT', old);
    await handoff(portal, 'antigo', 'NO_CREDIT', old);
    await message(portal, 'novo', 'IN', daysAgo(1));

    const thirty = (await get(portal, '?days=30').expect(200)).body as AgentResultsView;
    expect(thirty.conversations).toBe(1);
    expect(thirty.handedOff).toBe(0);
    expect(thirty.repliedMessages).toBe(0);
    expect(thirty.handoffsByReason).toEqual([]);
    expect(total(thirty.heatmap)).toBe(1);
    // O acompanhamento começou no primeiro evento, mesmo fora da janela.
    expect(thirty.trackingSince).toBe(old.toISOString());

    const ninety = (await get(portal, '?days=90').expect(200)).body as AgentResultsView;
    expect(ninety.conversations).toBe(2);
    expect(ninety.handedOff).toBe(1);
    expect(ninety.repliedMessages).toBe(1);
    expect(ninety.handoffsByReason).toEqual([{ reason: 'NO_CREDIT', count: 1 }]);
  });

  it('sem days usa 30 por padrão', async () => {
    const portal = await newPortal();
    const { body } = await get(portal).expect(200);
    expect((body as AgentResultsView).days).toBe(30);
  });

  /** 02h30 UTC de três dias atrás = 23h30 do dia anterior em São Paulo (UTC-3). */
  function lateNight() {
    const base = daysAgo(3);
    const at = new Date(
      Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), 2, 30),
    );
    return { at, utcDow: at.getUTCDay() };
  }

  it('heatmap no fuso de São Paulo: 23h30 locais caem na hora 23 do dia anterior ao UTC', async () => {
    const portal = await newPortal();
    const { at, utcDow } = lateNight();
    await message(portal, 'chat1', 'IN', at);
    // Resposta não entra no heatmap.
    await message(portal, 'chat1', 'OUT', at);

    const view = (await get(portal, '?days=7').expect(200)).body as AgentResultsView;
    expect(view.heatmap).toHaveLength(7);
    for (const row of view.heatmap) expect(row).toHaveLength(24);
    const localDow = (utcDow + 6) % 7;
    expect(view.heatmap[localDow]![23]).toBe(1);
    expect(total(view.heatmap)).toBe(1);
  });

  it('o fuso do horário de atendimento do agente prevalece', async () => {
    const portal = await newPortal('openrouter');
    await db
      .update(agent)
      .set({ businessHours: { timezone: 'Asia/Tokyo' } as never })
      .where(eq(agent.id, portal.agentId));
    const { at, utcDow } = lateNight();
    await message(portal, 'chat1', 'IN', at);

    const view = (await get(portal, '?days=7').expect(200)).body as AgentResultsView;
    expect(view.timezone).toBe('Asia/Tokyo');
    // 02h30 UTC = 11h30 em Tóquio (UTC+9), mesmo dia.
    expect(view.heatmap[utcDow]![11]).toBe(1);
    expect(total(view.heatmap)).toBe(1);
  });

  it('fuso inválido no agente cai em São Paulo', async () => {
    const portal = await newPortal();
    await db
      .update(agent)
      .set({ businessHours: { timezone: 'Lua/Base' } as never })
      .where(eq(agent.id, portal.agentId));

    const view = (await get(portal, '?days=7').expect(200)).body as AgentResultsView;
    expect(view.timezone).toBe('America/Sao_Paulo');
  });

  it('agente sem dados responde zeros e trackingSince nulo', async () => {
    const portal = await newPortal();
    const view = (await get(portal, '?days=90').expect(200)).body as AgentResultsView;
    expect(view).toEqual({
      days: 90,
      conversations: 0,
      withoutHandoff: 0,
      handedOff: 0,
      repliedMessages: 0,
      handoffsByReason: [],
      heatmap: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0)),
      timezone: 'America/Sao_Paulo',
      trackingSince: null,
    });
  });

  it('não mistura dados de outro agente', async () => {
    const portal = await newPortal();
    const other = await newPortal();
    await message(other, 'chat1', 'IN', daysAgo(1));
    await handoff(other, 'chat1', 'LIMIT', daysAgo(1));

    const view = (await get(portal).expect(200)).body as AgentResultsView;
    expect(view.conversations).toBe(0);
    expect(view.trackingSince).toBeNull();
  });

  it('agente de outro tenant responde 404', async () => {
    const portal = await newPortal();
    const other = await newPortal();
    await message(other, 'chat1', 'IN', daysAgo(1));

    const { body } = await get(portal, '', 'admin', other.agentId).expect(404);
    expect(body.error.code).toBe('AGENT_NOT_FOUND');
  });

  it('agente removido (status DELETED) responde 404', async () => {
    const portal = await newPortal();
    await message(portal, 'chat1', 'IN', daysAgo(1));
    await db.update(agent).set({ status: 'DELETED' }).where(eq(agent.id, portal.agentId));

    const { body } = await get(portal).expect(404);
    expect(body.error.code).toBe('AGENT_NOT_FOUND');
  });

  it('agentId que não é UUID responde 404', async () => {
    const portal = await newPortal();
    await get(portal, '', 'admin', 'nao-e-uuid').expect(404);
  });

  it('days fora de 7, 30 ou 90 responde 400', async () => {
    const portal = await newPortal();
    await get(portal, '?days=15').expect(400);
    await get(portal, '?days=abc').expect(400);
  });

  it('sem sessão 401 e sem permissão de gestão 403', async () => {
    const portal = await newPortal();
    await http().get(`/app/agents/${portal.agentId}/resultados`).expect(401);
    await get(portal, '', 'user').expect(403);
  });
});
