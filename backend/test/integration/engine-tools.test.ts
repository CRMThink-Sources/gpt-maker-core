import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import { eq, inArray } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import Redis from 'ioredis';
import type { Pool } from 'pg';
import { Logger } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeCrmPortal } from '../support/crm-portal';
import { ConversationHistoryRepository } from '../../src/modules/engine/conversation-history.repository';
import { ConversationHistoryService } from '../../src/modules/engine/conversation-history.service';
import { EngineLimits } from '../../src/modules/engine/engine-limits';
import { EngineError } from '../../src/modules/engine/engine.errors';
import { InternalEngine } from '../../src/modules/engine/internal.engine';
import { OpenRouterChatClient } from '../../src/modules/models';
import { PendingHandoffs } from '../../src/modules/channel/pending-handoff';
import { EngineToolboxService } from '../../src/modules/engine-tools/engine-toolbox.service';
import { intentionToolName } from '../../src/modules/engine-tools/intention-tools';
import { ToolCallRepository } from '../../src/modules/engine-tools/tool-call.repository';
import { CRM_GUIDANCE_DEFAULTS } from '../../src/modules/crm-tools/crm-guidance.defaults';
import type { CrmGuidanceService } from '../../src/modules/crm-tools/crm-guidance.service';
import { CrmToolsService } from '../../src/modules/crm-tools/crm-tools.service';
import {
  FieldCatalogService,
  FieldSettingsService,
  UserNamesService,
} from '../../src/modules/semantic';
import type { TestConversations } from '../../src/modules/agent-test';
import type { Env } from '../../src/config/env';
import type { Database } from '../../src/shared/database/database.module';
import type { EngineInput } from '../../src/modules/engine';
import { AgentEvents } from '../../src/modules/agents/agent-events';
import { AgentRepository } from '../../src/modules/agents/agent.repository';
import { CrmAccessService } from '../../src/modules/crm-tools/crm-access.service';
import type { GptMakerClient } from '../../src/modules/gptmaker/gptmaker.client';
import { BitrixError } from '../../src/modules/bitrix';
import { ApiIntentionCaller } from '../../src/modules/intentions/api-intention-caller';
import { IntentionRunner } from '../../src/modules/intentions/intention-runner';
import type { TriggerActionExecutor } from '../../src/modules/triggers';
import { ActionRotation } from '../../src/modules/triggers/actions/action-rotation';
import type { ActionContext } from '../../src/modules/triggers/actions/action-executor';
import { configureFieldCipher, fieldCipher } from '../../src/shared/crypto/field-cipher';
import { metricsRegistry } from '../../src/shared/metrics/metrics';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const {
  agent,
  agentCrmAccess,
  agentIntention,
  aiModel,
  conversationMessage,
  intentionExecution,
  tenant,
} = schema;

/** Tudo que o Nest escreveu em log durante `fn`, como um texto só. */
async function capturingLogs(fn: () => Promise<unknown>) {
  const lines: string[] = [];
  const record = (...args: unknown[]) => {
    lines.push(
      args
        .map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : JSON.stringify(a)))
        .join(' '),
    );
  };
  const spies = (['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const).map((level) =>
    vi.spyOn(Logger.prototype, level).mockImplementation(record),
  );
  try {
    await fn();
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
  return lines.join('\n');
}

/** Ferramentas do motor interno: intenções do agente da conversa (spec agent-engine-tools). */
describe('ferramentas de intenção do motor interno', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let pool: Pool;
  let redis: Redis;
  let db: NodePgDatabase<typeof schema>;
  let toolbox: EngineToolboxService;
  let runner: IntentionRunner;
  let api: ApiIntentionCaller;
  let calls: Array<{ type: string; context: ActionContext }>;
  let modelId: string;
  let tenantA: string;
  let agentA: string;
  let agentA2: string;
  let tenantB: string;
  let agentB: string;
  let intentionA: typeof agentIntention.$inferSelect;
  let customerApi: http.Server;
  let customerUrl: string;
  let apiCalls: Array<{ url?: string; headers: http.IncomingHttpHeaders; body: string }>;
  let apiReply: { status: number; body: string };

  const input = (overrides: Partial<EngineInput> = {}): EngineInput => ({
    engine: 'internal',
    tenantId: tenantA,
    agentId: agentA,
    gptmakerAgentId: null,
    contextId: `${tenantA}:dialogo-1`,
    chatName: 'Maria',
    text: 'quero fazer um pedido',
    attachment: null,
    messageId: randomUUID(),
    source: 'channel',
    ...overrides,
  });
  const call = (name: string, args: unknown) => ({
    id: 'call_1',
    type: 'function' as const,
    function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) },
  });

  const newTenant = async (installationId: string) => {
    const code = randomBytes(3).toString('hex');
    const [t] = await db
      .insert(tenant)
      .values({ installationId, memberId: code, domain: `${code}.b24.com`, tenantCode: code })
      .returning();
    await db.update(tenant).set({ status: 'ACTIVE' }).where(eq(tenant.id, t!.id));
    return t!.id;
  };
  const newAgent = async (tenantId: string, name: string) => {
    const [a] = await db
      .insert(agent)
      .values({
        tenantId,
        gptmakerAgentId: null,
        name,
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId,
        webhookTokenHash: randomUUID(),
      })
      .returning();
    return a!.id;
  };
  const newIntention = async (
    tenantId: string,
    agentId: string,
    values: Partial<typeof agentIntention.$inferInsert> = {},
  ) => {
    const [i] = await db
      .insert(agentIntention)
      .values({
        tenantId,
        agentId,
        kind: 'BITRIX',
        name: `Registrar pedido ${randomBytes(2).toString('hex')}`,
        whenToUse: 'Quando o cliente fizer um pedido',
        httpMethod: 'POST',
        url: '',
        fields: [
          { name: 'Nome', jsonName: 'nome', description: 'nome', type: 'STRING', required: true },
          { name: 'Pedido', jsonName: 'pedido', description: 'n', type: 'NUMBER', required: false },
        ],
        actions: [{ type: 'CREATE_LEAD', config: { fields: { TITLE: 'Pedido {{fields.nome}}' } } }],
        ...values,
      })
      .returning();
    return i!;
  };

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
    const executor = {
      execute: async (action: { type: string }, context: ActionContext) => {
        calls.push({ type: action.type, context });
        return { leadId: 77 };
      },
    } as unknown as TriggerActionExecutor;
    runner = new IntentionRunner(
      executor,
      new PendingHandoffs(redis),
      new ActionRotation(redis),
      db,
      redis,
    );
    // Em teste a API do cliente é local; o guarda continua valendo para qualquer outro endereço.
    api = new ApiIntentionCaller({ isBlocked: (address) => address === '127.0.0.2' });
    toolbox = new EngineToolboxService(
      db,
      runner,
      api,
      { callerFor: async () => ({ status: 'disabled' }) } as unknown as CrmToolsService,
      new ToolCallRepository(db),
    );
    customerApi = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        apiCalls.push({
          url: req.url,
          headers: req.headers,
          body: Buffer.concat(chunks).toString(),
        });
        res.writeHead(apiReply.status).end(apiReply.body);
      });
    });
    await new Promise<void>((done) => customerApi.listen(0, '127.0.0.1', done));
    customerUrl = `http://127.0.0.1:${(customerApi.address() as AddressInfo).port}`;
    const [model] = await db
      .insert(aiModel)
      .values({ code: 'M_TOOLS', displayName: 'M', creditsPerResponse: 1 })
      .returning();
    modelId = model!.id;
  });

  beforeEach(async () => {
    calls = [];
    apiCalls = [];
    apiReply = { status: 200, body: '{"pedido":"123","situacao":"enviado"}' };
    await redis.flushall();
    tenantA = await newTenant(randomBytes(4).toString('hex'));
    tenantB = await newTenant(randomBytes(4).toString('hex'));
    agentA = await newAgent(tenantA, 'Ana');
    agentA2 = await newAgent(tenantA, 'Beto');
    agentB = await newAgent(tenantB, 'Caio');
    intentionA = await newIntention(tenantA, agentA);
  });

  afterAll(async () => {
    redis?.disconnect();
    await pool?.end();
    await new Promise((done) => customerApi?.close(done));
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  const executions = () =>
    db.select().from(intentionExecution).where(eq(intentionExecution.intentionId, intentionA.id));

  describe('definitions', () => {
    it('oferece só as intenções ativas do agente da conversa', async () => {
      await newIntention(tenantA, agentA, { active: false });
      await newIntention(tenantA, agentA, { deletedAt: new Date() });
      await newIntention(tenantA, agentA2);
      await newIntention(tenantB, agentB);

      const tools = await toolbox.definitions(input());

      expect(tools.map((t) => t.function.name)).toEqual([intentionToolName(intentionA)]);
      expect(tools[0]!.function.parameters).toMatchObject({ required: ['nome'] });
    });

    it('agente sem intenção ativa conversa sem ferramentas', async () => {
      expect(await toolbox.definitions(input({ agentId: agentA2 }))).toEqual([]);
    });

    it('oferece também a intenção de API do cliente', async () => {
      await db
        .update(agentIntention)
        .set({ active: false })
        .where(eq(agentIntention.id, intentionA.id));
      const api = await newIntention(tenantA, agentA, { kind: 'WEBHOOK', url: customerUrl });
      const tools = await toolbox.definitions(input());
      expect(tools.map((t) => t.function.name)).toEqual([intentionToolName(api)]);
    });
  });

  describe('run', () => {
    it('executa as ações com os campos e devolve o resumo ao modelo', async () => {
      const reply = await toolbox
        .run(call(intentionToolName(intentionA), { nome: 'Maria', pedido: 3 }), input())
        .then((r) => r.content);

      expect(reply).toBe('Feito: lead criado.');
      expect(calls).toHaveLength(1);
      expect(calls[0]!.context.template).toMatchObject({
        fields: { nome: 'Maria', pedido: '3' },
        contact: { name: 'Maria' },
        dialog: { id: 'dialogo-1' },
      });
      expect(await executions()).toEqual([
        expect.objectContaining({ status: 'SUCCESS', dialogId: 'dialogo-1' }),
      ]);
    });

    it('a mesma chamada no mesmo diálogo não executa de novo', async () => {
      const args = { nome: 'Maria' };
      await toolbox.run(call(intentionToolName(intentionA), args), input()).then((r) => r.content);
      await toolbox.run(call(intentionToolName(intentionA), args), input()).then((r) => r.content);
      expect(calls).toHaveLength(1);
    });

    it('ferramenta que não existe: nada é executado', async () => {
      expect(await toolbox.run(call('apagar_tudo', {}), input()).then((r) => r.content)).toContain(
        'não existe',
      );
      expect(calls).toEqual([]);
    });

    it('intenção de outro agente ou de outro tenant responde como inexistente', async () => {
      const other = await newIntention(tenantA, agentA2);
      const foreign = await newIntention(tenantB, agentB);
      for (const intention of [other, foreign]) {
        expect(
          await toolbox
            .run(call(intentionToolName(intention), { nome: 'X' }), input())
            .then((r) => r.content),
        ).toContain('não existe');
      }
      expect(calls).toEqual([]);
      const recorded = await db
        .select()
        .from(intentionExecution)
        .where(inArray(intentionExecution.intentionId, [other.id, foreign.id]));
      expect(recorded).toEqual([]);
    });

    it('argumentos inválidos voltam ao modelo e nada é executado', async () => {
      const name = intentionToolName(intentionA);
      expect(
        await toolbox.run(call(name, { pedido: 3 }), input()).then((r) => r.content),
      ).toContain('nome (obrigatório)');
      expect(
        await toolbox
          .run(call(name, { nome: 'A', pedido: 'três' }), input())
          .then((r) => r.content),
      ).toContain('pedido (deve ser número)');
      expect(await toolbox.run(call(name, 'não é json'), input()).then((r) => r.content)).toContain(
        'JSON',
      );
      expect(calls).toEqual([]);
    });

    it('intenção desativada depois de oferecida: recusa como inexistente', async () => {
      const name = intentionToolName(intentionA);
      await db
        .update(agentIntention)
        .set({ active: false })
        .where(eq(agentIntention.id, intentionA.id));
      expect(
        await toolbox.run(call(name, { nome: 'Maria' }), input()).then((r) => r.content),
      ).toContain('não existe');
      expect(calls).toEqual([]);
    });

    it('conversa de teste: simulada, nada executado no portal', async () => {
      const reply = await toolbox
        .run(
          call(intentionToolName(intentionA), { nome: 'Maria' }),
          input({ contextId: `${tenantA}:t-0a1b2c3d4e`, source: 'test' }),
        )
        .then((r) => r.content);
      expect(reply).toContain('Conversa de teste');
      expect(calls).toEqual([]);
    });

    it('portal inativo: a ação não roda e o modelo recebe a orientação', async () => {
      await db.update(tenant).set({ status: 'SUSPENDED' }).where(eq(tenant.id, tenantA));
      const reply = await toolbox
        .run(call(intentionToolName(intentionA), { nome: 'M' }), input())
        .then((r) => r.content);
      expect(reply).toContain('equipe vai dar continuidade');
      expect(calls).toEqual([]);
    });

    describe('intenção de API do cliente', () => {
      const newApiIntention = (values: Partial<typeof agentIntention.$inferInsert> = {}) =>
        newIntention(tenantA, agentA, {
          kind: 'WEBHOOK',
          httpMethod: 'GET',
          url: `${customerUrl}/pedidos/{{nome}}`,
          actions: [],
          headers: [
            { name: 'X-Api-Key', valueEncrypted: fieldCipher().encrypt('chave-do-cliente') },
          ],
          ...values,
        });

      it('modo API: o corpo da resposta volta ao modelo, compactado', async () => {
        const intention = await newApiIntention();
        apiReply.body = '{\n  "pedido": "123",\n  "situacao": "enviado"\n}';

        const reply = await toolbox
          .run(call(intentionToolName(intention), { nome: 'Maria' }), input())
          .then((r) => r.content);

        expect(reply).toBe('{"pedido":"123","situacao":"enviado"}');
        expect(apiCalls).toHaveLength(1);
        expect(apiCalls[0]!.url).toBe('/pedidos/Maria');
        expect(apiCalls[0]!.headers['x-api-key']).toBe('chave-do-cliente');
      });

      it('modo instruções: chama a API e devolve as instruções, não o corpo', async () => {
        const intention = await newApiIntention({
          responseMode: 'INSTRUCTIONS',
          instructions: 'Avise o cliente que o pedido foi recebido.',
        });
        const reply = await toolbox
          .run(call(intentionToolName(intention), { nome: 'Maria' }), input())
          .then((r) => r.content);
        expect(reply).toBe('Avise o cliente que o pedido foi recebido.');
        expect(reply).not.toContain('enviado');
        expect(apiCalls).toHaveLength(1);
      });

      it('conversa de teste: a API do cliente não é chamada', async () => {
        const intention = await newApiIntention();
        const reply = await toolbox
          .run(
            call(intentionToolName(intention), { nome: 'Maria' }),
            input({ contextId: `${tenantA}:t-0a1b2c3d4e`, source: 'test' }),
          )
          .then((r) => r.content);
        expect(reply).toContain('Conversa de teste');
        expect(apiCalls).toEqual([]);
      });

      it('portal inativo: a API do cliente não é chamada', async () => {
        const intention = await newApiIntention();
        await db.update(tenant).set({ status: 'SUSPENDED' }).where(eq(tenant.id, tenantA));
        const reply = await toolbox
          .run(call(intentionToolName(intention), { nome: 'M' }), input())
          .then((r) => r.content);
        expect(reply).toContain('equipe vai dar continuidade');
        expect(apiCalls).toEqual([]);
      });

      it.each([
        ['erro da API do cliente', { status: 500, body: 'senha=segredo-do-cliente' }, undefined],
        ['destino na rede interna', undefined, 'http://127.0.0.2:9/interno'],
      ])('%s: o modelo recebe só o texto amigável', async (_nome, response, url) => {
        if (response) apiReply = response;
        const intention = await newApiIntention(url ? { url } : {});
        const reply = await toolbox
          .run(call(intentionToolName(intention), { nome: 'M' }), input())
          .then((r) => r.content);
        expect(reply).toContain('A ação não está disponível agora');
        expect(reply).not.toMatch(/segredo|500|127\.0\.0\.2|interno/);
      });

      it('resposta enorme chega truncada ao modelo', async () => {
        const intention = await newApiIntention();
        apiReply.body = 'x'.repeat(200_000);
        const reply = await toolbox
          .run(call(intentionToolName(intention), { nome: 'M' }), input())
          .then((r) => r.content);
        expect(reply.length).toBeLessThan(70_000);
        expect(reply).toContain('resposta cortada');
      });
    });

    describe('segredos fora de log, métrica e erro', () => {
      const SECRETS = ['CHAVE-SECRETA-9f3a', 'CLIENTE-PRIVADO-7b2c', 'TOKEN-NO-CORPO-1d4e'];

      it.each([
        ['sucesso', { status: 200, body: '{"ok":true}' }, undefined],
        ['erro da API', { status: 500, body: 'TOKEN-NO-CORPO-1d4e' }, undefined],
        ['destino proibido', undefined, 'http://127.0.0.2:9/CLIENTE-PRIVADO-7b2c'],
      ])('%s', async (_nome, response, url) => {
        if (response) apiReply = response;
        const intention = await newIntention(tenantA, agentA, {
          kind: 'WEBHOOK',
          httpMethod: 'POST',
          url: url ?? `${customerUrl}/CLIENTE-PRIVADO-7b2c?segredo={{nome}}`,
          actions: [],
          body: '{"token": "TOKEN-NO-CORPO-1d4e", "nome": "{{nome}}"}',
          headers: [
            { name: 'X-Api-Key', valueEncrypted: fieldCipher().encrypt('CHAVE-SECRETA-9f3a') },
          ],
        });

        let reply = '';
        const logs = await capturingLogs(async () => {
          reply = await toolbox
            .run(call(intentionToolName(intention), { nome: 'CLIENTE-PRIVADO-7b2c' }), input())
            .then((r) => r.content);
        });

        const metrics = await metricsRegistry.metrics();
        for (const secret of SECRETS) {
          expect(logs, `log com ${secret}`).not.toContain(secret);
          expect(metrics, `métrica com ${secret}`).not.toContain(secret);
          expect(reply === '{"ok":true}' ? '' : reply, `resposta com ${secret}`).not.toContain(
            secret,
          );
        }
        // O que fica registrado é só método, destino, status e duração.
        expect(logs).toContain('chamada de API da intenção');
      });
    });

    it('erro inesperado vira texto amigável, sem detalhe técnico', async () => {
      const broken = new EngineToolboxService(
        db,
        {
          executeBitrix: async () => {
            throw new Error('connect ECONNREFUSED 10.0.0.1:5432 senha=segredo');
          },
        } as unknown as IntentionRunner,
        new ApiIntentionCaller(),
        { callerFor: async () => ({ status: 'disabled' }) } as unknown as CrmToolsService,
        new ToolCallRepository(db),
      );

      const reply = await broken
        .run(call(intentionToolName(intentionA), { nome: 'M' }), input())
        .then((r) => r.content);

      expect(reply).toContain('Peça desculpas ao cliente');
      expect(reply).not.toMatch(/ECONNREFUSED|10\.0\.0\.1|segredo/);
    });
  });
  describe('ferramentas de CRM', () => {
    const TEST_DIALOG = 't-0a1b2c3d4e';
    let portal: FakeCrmPortal;
    let crm: CrmToolsService;
    let crmToolbox: EngineToolboxService;
    let simulatedClient: { type: 'contact' | 'lead' | 'company'; id: number } | null;

    const crmNames = ['consultar_cliente', 'negocios_do_cliente', 'etapas_do_funil'];
    const enableCrm = (tenantId: string, agentId: string, status = 'CONNECTED' as const) =>
      db.insert(agentCrmAccess).values({ tenantId, agentId, status });

    const build = (ratePerMinute = 60) => {
      portal = new FakeCrmPortal();
      portal.records.contact['12'] = {
        ID: '12',
        NAME: 'Maria',
        LAST_NAME: 'Souza',
        ASSIGNED_BY_ID: '7',
      };
      portal.records.deal['1'] = {
        ID: '1',
        TITLE: 'Negócio 1',
        CONTACT_ID: '12',
        CATEGORY_ID: '3',
        STAGE_ID: 'C3:PREPARATION',
        STAGE_SEMANTIC_ID: 'P',
        OPPORTUNITY: '1500.00',
        CURRENCY_ID: 'BRL',
        ASSIGNED_BY_ID: '7',
        DATE_CREATE: '2026-10-10T10:00:00+03:00',
      };
      portal.dialogs['dialogo-1'] = 'LEAD|0|COMPANY|0|CONTACT|12|DEAL|0';
      const client = portal.asClient();
      crm = new CrmToolsService(
        client,
        new FieldCatalogService(client, redis),
        new FieldSettingsService(db as unknown as Database),
        new UserNamesService(client, redis),
        db as unknown as Database,
        redis,
        {
          DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
          CRM_TOOLS_RATE_PER_MINUTE: ratePerMinute,
          CRM_TOOLS_ENABLED: true,
        } as Env,
        { simulatedClient: async () => simulatedClient } as unknown as TestConversations,
        { current: async () => CRM_GUIDANCE_DEFAULTS } as CrmGuidanceService,
      );
      crmToolbox = new EngineToolboxService(
        db,
        {} as IntentionRunner,
        new ApiIntentionCaller(),
        crm,
        new ToolCallRepository(db),
      );
    };

    beforeEach(() => {
      simulatedClient = null;
      build();
    });

    const names = async (over: Partial<EngineInput> = {}) =>
      (await crmToolbox.definitions(input(over))).map((tool) => tool.function.name);

    it('CRM habilitado: as três ferramentas, sem as de agenda, e as intenções continuam', async () => {
      await enableCrm(tenantA, agentA);
      expect(await names()).toEqual([...crmNames, intentionToolName(intentionA)]);
    });

    it.each(['DISABLED', 'CONNECTING', 'ERROR'] as const)(
      'acesso %s: nenhuma ferramenta de CRM é oferecida nem executada',
      async (status) => {
        await enableCrm(tenantA, agentA, status as 'CONNECTED');
        expect(await names()).toEqual([intentionToolName(intentionA)]);
        expect(
          await crmToolbox.run(call('consultar_cliente', {}), input()).then((r) => r.content),
        ).toContain('não existe');
        expect(portal.calls).toEqual([]);
      },
    );

    it('agente sem acesso, inativo ou de outro tenant: o CRM do outro não vale', async () => {
      await enableCrm(tenantA, agentA);
      // Habilitado só para o agente A: o A2 do mesmo tenant e o do outro tenant não ganham o CRM.
      expect(await names({ agentId: agentA2 })).toEqual([]);
      expect(await names({ tenantId: tenantB, agentId: agentA })).toEqual([]);
      await db.update(agent).set({ status: 'INACTIVE' }).where(eq(agent.id, agentA));
      expect(await names()).toEqual([intentionToolName(intentionA)]);
      expect(
        await crmToolbox.run(call('consultar_cliente', {}), input()).then((r) => r.content),
      ).toContain('não existe');
      expect(portal.calls).toEqual([]);
    });

    it('habilitar e desabilitar pelo serviço de acesso liga e desliga as ferramentas na mensagem seguinte', async () => {
      const access = new CrmAccessService(
        new AgentRepository(db as unknown as Database),
        {} as GptMakerClient,
        new AgentEvents(),
        db as unknown as Database,
        redis,
        { CRM_TOOLS_ENABLED: true } as Env,
      );
      expect(await names()).toEqual([intentionToolName(intentionA)]);

      expect(await access.update(tenantA, agentA, { enabled: true })).toMatchObject({
        status: 'CONNECTED',
      });
      expect(await names()).toEqual([...crmNames, intentionToolName(intentionA)]);

      await access.update(tenantA, agentA, { enabled: false });
      expect(await names()).toEqual([intentionToolName(intentionA)]);
      expect(
        await crmToolbox.run(call('consultar_cliente', {}), input()).then((r) => r.content),
      ).toContain('não existe');
    });

    it('consultar_cliente: devolve o cliente do diálogo, com a referência', async () => {
      await enableCrm(tenantA, agentA);
      const reply = JSON.parse(
        await crmToolbox.run(call('consultar_cliente', {}), input()).then((r) => r.content),
      );
      expect(reply.cliente).toMatchObject({ tipo: 'contato', nome: 'Maria Souza' });
      expect(reply.negocios_em_andamento).toHaveLength(1);
      expect(crm.refs.verify(tenantA, reply.cliente.referencia)).toEqual({
        type: 'contact',
        id: 12,
      });
    });

    it('negocios_do_cliente e etapas_do_funil: usam a referência e o funil', async () => {
      await enableCrm(tenantA, agentA);
      const { cliente } = JSON.parse(
        await crmToolbox.run(call('consultar_cliente', {}), input()).then((r) => r.content),
      );
      const deals = JSON.parse(
        await crmToolbox
          .run(
            call('negocios_do_cliente', { cliente: cliente.referencia, situacao: 'em_andamento' }),
            input(),
          )
          .then((r) => r.content),
      );
      expect(deals.negocios).toEqual([expect.objectContaining({ titulo: 'Negócio 1' })]);
      const stages = JSON.parse(
        await crmToolbox.run(call('etapas_do_funil', {}), input()).then((r) => r.content),
      );
      expect(stages.funis).toContainEqual(expect.objectContaining({ funil: 'Vendas B2B' }));
    });

    it('referência de outro tenant: cliente não encontrado, sem consultar o CRM', async () => {
      await enableCrm(tenantA, agentA);
      const foreign = crm.refs.issue(tenantB, 'contact', 12);
      const reply = await crmToolbox
        .run(call('negocios_do_cliente', { cliente: foreign }), input())
        .then((r) => r.content);
      expect(reply).toContain('Cliente não encontrado');
      expect(portal.count('crm.deal.list')).toBe(0);
    });

    it('conversa de teste: usa o cliente simulado, sem a Linha Aberta', async () => {
      await enableCrm(tenantA, agentA);
      simulatedClient = { type: 'contact', id: 12 };
      const reply = JSON.parse(
        await crmToolbox
          .run(
            call('consultar_cliente', {}),
            input({ contextId: `${tenantA}:${TEST_DIALOG}`, source: 'test' }),
          )
          .then((r) => r.content),
      );
      expect(reply.cliente).toMatchObject({ nome: 'Maria Souza' });
      expect(portal.count('imopenlines.dialog.get')).toBe(0);
    });

    it('diálogo sem vínculo no CRM: cliente não identificado', async () => {
      await enableCrm(tenantA, agentA);
      portal.dialogs['dialogo-1'] = 'LEAD|0|COMPANY|0|CONTACT|0|DEAL|0';
      const reply = JSON.parse(
        await crmToolbox.run(call('consultar_cliente', {}), input()).then((r) => r.content),
      );
      expect(reply.cliente).toBeNull();
    });

    it('tenant fora do ar: nada é consultado e o modelo responde sem os dados', async () => {
      await enableCrm(tenantA, agentA);
      await db.update(tenant).set({ status: 'SUSPENDED' }).where(eq(tenant.id, tenantA));
      const reply = await crmToolbox
        .run(call('consultar_cliente', {}), input())
        .then((r) => r.content);
      expect(reply).toContain('equipe vai verificar');
      expect(portal.calls).toEqual([]);
    });

    it('argumentos inválidos voltam ao modelo sem consultar o CRM', async () => {
      await enableCrm(tenantA, agentA);
      expect(
        await crmToolbox.run(call('negocios_do_cliente', {}), input()).then((r) => r.content),
      ).toContain('cliente');
      expect(portal.calls).toEqual([]);
    });

    it('Bitrix24 fora do ar: o modelo recebe a orientação, sem detalhe técnico', async () => {
      await enableCrm(tenantA, agentA);
      portal.failing.set(
        'imopenlines.dialog.get',
        new BitrixError('UNAVAILABLE', 'imopenlines.dialog.get', 'TIMEOUT', 'segredo interno'),
      );
      const reply = await crmToolbox
        .run(call('consultar_cliente', {}), input())
        .then((r) => r.content);
      expect(reply).toContain('temporariamente indisponíveis');
      expect(reply).not.toMatch(/segredo|TIMEOUT|imopenlines/);
    });

    it('limite por minuto soma o MCP e o motor interno do mesmo agente', async () => {
      build(3);
      await enableCrm(tenantA, agentA);
      const caller = { tenantId: tenantA, agentId: agentA, installationId: 1 };
      // Duas chamadas pelo caminho do MCP gastam a cota do agente.
      await crm.pipelineStages(caller);
      await crm.pipelineStages(caller);
      expect(
        await crmToolbox.run(call('etapas_do_funil', {}), input()).then((r) => r.content),
      ).toContain('funis');
      expect(
        await crmToolbox.run(call('etapas_do_funil', {}), input()).then((r) => r.content),
      ).toContain('Limite de consultas');
      // Outro agente do mesmo tenant tem a própria cota.
      await enableCrm(tenantA, agentA2);
      expect(
        await crmToolbox
          .run(call('etapas_do_funil', {}), input({ agentId: agentA2 }))
          .then((r) => r.content),
      ).toContain('funis');
    });

    describe('motor interno com ferramentas de CRM', () => {
      let openrouter: http.Server;
      let baseUrl: string;
      let requests: Array<{ messages: Array<{ role: string; content: unknown }> }>;
      let script: Array<Record<string, unknown>>;
      let engineModelId: string;

      beforeAll(async () => {
        openrouter = http.createServer((req, res) => {
          const chunks: Buffer[] = [];
          req.on('data', (chunk: Buffer) => chunks.push(chunk));
          req.on('end', () => {
            requests.push(JSON.parse(Buffer.concat(chunks).toString()));
            const message = script.shift() ?? { content: 'Resposta final' };
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
              JSON.stringify({
                choices: [{ message }],
                usage: { prompt_tokens: 10, completion_tokens: 2 },
              }),
            );
          });
        });
        await new Promise<void>((done) => openrouter.listen(0, '127.0.0.1', done));
        baseUrl = `http://127.0.0.1:${(openrouter.address() as AddressInfo).port}/api/v1`;
        const [model] = await db
          .insert(aiModel)
          .values({
            code: 'openai/m-crm-engine',
            displayName: 'Interno',
            creditsPerResponse: 1,
            provider: 'openrouter',
            openrouterModelId: 'openai/m-crm-engine',
            pricePromptUsd: '0.0000004',
            priceCompletionUsd: '0.0000016',
            priceSnapshotAt: new Date(),
            contextLength: 128_000,
          })
          .returning();
        engineModelId = model!.id;
      });

      afterAll(async () => {
        await new Promise((done) => openrouter?.close(done));
      });

      const toolCall = (name: string, args: unknown = {}) => ({
        content: null,
        tool_calls: [
          { id: 'c1', type: 'function', function: { name, arguments: JSON.stringify(args) } },
        ],
      });

      const makeEngine = (crmToolbox: EngineToolboxService, rounds = 5) => {
        const database = db as unknown as Database;
        const env = {
          ENGINE_MAX_OUTPUT_TOKENS: 500,
          ENGINE_MAX_TOOL_ROUNDS: rounds,
          ENGINE_DAILY_LIMIT_PER_AGENT: 1000,
          ENGINE_DAILY_LIMIT_PER_TENANT: 5000,
        } as Env;
        return new InternalEngine(
          database,
          new ConversationHistoryService(new ConversationHistoryRepository(database)),
          new OpenRouterChatClient({
            baseUrl,
            apiKey: 'sk-teste',
            timeoutMs: 3000,
            maxAttempts: 1,
          }),
          new EngineLimits(redis, env),
          env,
          undefined,
          crmToolbox,
        );
      };

      it('o resultado do CRM chega ao modelo e fica no histórico cifrado, mas fora do log', async () => {
        requests = [];
        await db.update(agent).set({ modelId: engineModelId }).where(eq(agent.id, agentA));
        portal.dialogs['dialogo-1'] = 'LEAD|0|COMPANY|0|CONTACT|12|DEAL|1';
        await db
          .insert(agentCrmAccess)
          .values({ tenantId: tenantA, agentId: agentA, status: 'CONNECTED' });
        const engine = makeEngine(crmToolbox);

        script = [toolCall('consultar_cliente'), { content: 'Oi! Como posso ajudar?' }];
        let reply: Awaited<ReturnType<typeof engine.reply>> = null;
        const logs = await capturingLogs(async () => {
          reply = await engine.reply(input({ text: 'Oi' }));
        });

        expect(reply).toMatchObject({ message: 'Oi! Como posso ajudar?' });
        // O modelo recebeu o resultado da ferramenta (dados do cliente) no segundo ciclo...
        const tool = requests[1]!.messages.find((m) => m.role === 'tool');
        expect(String(tool?.content)).toContain('Maria Souza');
        // ... o histórico guarda a conversa e o resultado da ferramenta (cifrado, spec
        // internal-engine "Histórico próprio")...
        const stored = await db
          .select()
          .from(conversationMessage)
          .where(eq(conversationMessage.tenantId, tenantA));
        expect(stored.map((row) => row.role)).toEqual(['USER', 'TOOL', 'ASSISTANT']);
        expect(stored[1]!.content.startsWith('consultar_cliente\n')).toBe(true);
        // ... e nada do que o CRM devolveu foi para o log.
        expect(logs).not.toMatch(/Maria|Souza|Negócio 1/);

        // Na mensagem seguinte o modelo recebe o resultado no prompt (não como mensagem de
        // ferramenta) e não precisa consultar de novo.
        requests = [];
        script = [{ content: 'Claro.' }];
        await engine.reply(input({ text: 'e agora?' }));
        expect(requests[0]!.messages.map((m) => m.role)).not.toContain('tool');
        expect(String(requests[0]!.messages[0]!.content)).toContain('Maria Souza');
      });

      describe('ponta a ponta: intenções e CRM juntos', () => {
        const toolCalls = (...names: string[]) => ({
          content: null,
          tool_calls: names.map((name, index) => ({
            id: `c${index}`,
            type: 'function',
            function: {
              name,
              arguments: JSON.stringify(crmNames.includes(name) ? {} : { nome: 'Maria' }),
            },
          })),
        });
        const history = (tenantId: string) =>
          db.select().from(conversationMessage).where(eq(conversationMessage.tenantId, tenantId));
        const offered = (index: number) =>
          ((requests[index] as { tools?: Array<{ function: { name: string } }> }).tools ?? []).map(
            (tool) => tool.function.name,
          );

        let bitrixIntention: typeof agentIntention.$inferSelect;
        let apiIntention: typeof agentIntention.$inferSelect;
        let full: EngineToolboxService;

        beforeEach(async () => {
          requests = [];
          await db.update(agent).set({ modelId: engineModelId }).where(eq(agent.id, agentA));
          await db.update(agent).set({ modelId: engineModelId }).where(eq(agent.id, agentA2));
          await db.update(agent).set({ modelId: engineModelId }).where(eq(agent.id, agentB));
          portal.dialogs['dialogo-1'] = 'LEAD|0|COMPANY|0|CONTACT|12|DEAL|1';
          await enableCrm(tenantA, agentA);
          bitrixIntention = intentionA;
          apiIntention = await newIntention(tenantA, agentA, {
            kind: 'WEBHOOK',
            name: 'Consultar pedido',
            httpMethod: 'GET',
            url: `${customerUrl}/pedidos/{{nome}}`,
            actions: [],
          });
          full = new EngineToolboxService(db, runner, api, crm, new ToolCallRepository(db));
        });

        it('o modelo usa a ação do Bitrix24, a API do cliente e o CRM na mesma resposta', async () => {
          script = [
            toolCalls(
              intentionToolName(bitrixIntention),
              intentionToolName(apiIntention),
              'consultar_cliente',
            ),
            { content: 'Pedido registrado, Maria!' },
          ];
          const reply = await makeEngine(full).reply(input({ text: 'quero fazer um pedido' }));

          expect(reply?.message).toBe('Pedido registrado, Maria!');
          expect(offered(0)).toEqual(
            expect.arrayContaining([
              ...crmNames,
              intentionToolName(bitrixIntention),
              intentionToolName(apiIntention),
            ]),
          );
          // Ação no portal, API do cliente e CRM foram executados uma vez cada.
          expect(calls.map((c) => c.type)).toEqual(['CREATE_LEAD']);
          expect(apiCalls).toHaveLength(1);
          expect(portal.count('crm.contact.get')).toBeGreaterThan(0);
          // As três respostas voltaram ao modelo, em ordem.
          const results = requests[1]!.messages.filter((m) => m.role === 'tool');
          expect(results).toHaveLength(3);
          expect(String(results[0]!.content)).toBe('Feito: lead criado.');
          expect(String(results[1]!.content)).toContain('situacao');
          expect(String(results[2]!.content)).toContain('Maria Souza');
          // Uso somado dos dois ciclos; só a consulta ao CRM entra no histórico (ação no Bitrix24 e
          // API do cliente, não).
          expect(reply?.usage).toMatchObject({ promptTokens: 20, completionTokens: 4 });
          expect((await history(tenantA)).map((row) => row.role)).toEqual([
            'USER',
            'TOOL',
            'ASSISTANT',
          ]);
        });

        it('ciclos esgotados: falha permanente, sem histórico, sem resposta e sem uso', async () => {
          script = Array.from({ length: 5 }, () => toolCalls('etapas_do_funil'));
          const failure = await makeEngine(full, 2)
            .reply(input())
            .catch((error: unknown) => error);

          expect(failure).toBeInstanceOf(EngineError);
          // 1 chamada inicial + 2 ciclos de ferramenta.
          expect(requests).toHaveLength(3);
          expect(await history(tenantA)).toEqual([]);
        });

        it('agentes e tenants não enxergam as ferramentas uns dos outros', async () => {
          await newIntention(tenantB, agentB, { name: 'Segredo do tenant B' });
          const engine = makeEngine(full);

          // Outro agente do mesmo tenant: sem intenção e sem CRM habilitado, sem ferramenta nenhuma.
          await engine.reply(input({ agentId: agentA2, contextId: `${tenantA}:dialogo-2` }));
          expect(offered(0)).toEqual([]);
          expect(requests[0]).not.toHaveProperty('tools');

          // Agente de outro tenant: só as dele, e nunca as do tenant A.
          requests = [];
          await engine.reply(
            input({ tenantId: tenantB, agentId: agentB, contextId: `${tenantB}:dialogo-1` }),
          );
          const names = offered(0);
          expect(names).toHaveLength(1);
          expect(names).not.toContain(intentionToolName(bitrixIntention));
          expect(names).not.toEqual(expect.arrayContaining(crmNames));

          // Chamar pelo nome da intenção do tenant A a partir do B responde como inexistente.
          script = [toolCalls(intentionToolName(bitrixIntention)), { content: 'ok' }];
          requests = [];
          await engine.reply(
            input({ tenantId: tenantB, agentId: agentB, contextId: `${tenantB}:dialogo-1` }),
          );
          const result = requests[1]!.messages.find((m) => m.role === 'tool');
          expect(String(result?.content)).toContain('não existe');
          expect(calls).toEqual([]);
        });
      });
    });
  });
});
