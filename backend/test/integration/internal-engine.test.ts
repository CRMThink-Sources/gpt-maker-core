import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import { eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import Redis from 'ioredis';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../../src/config/env';
import { DAILY_LIMIT_NOTICE, EngineLimits } from '../../src/modules/engine/engine-limits';
import { ConversationHistoryRepository } from '../../src/modules/engine/conversation-history.repository';
import { ConversationHistoryService } from '../../src/modules/engine/conversation-history.service';
import { EngineError } from '../../src/modules/engine/engine.errors';
import type { EngineInput } from '../../src/modules/engine/engine.types';
import { InternalEngine } from '../../src/modules/engine/internal.engine';
import { OpenRouterChatClient } from '../../src/modules/models';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import type { Database } from '../../src/shared/database/database.module';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';

const { agent, aiModel, conversationMessage, tenant } = schema;

type Sent = { model: string; messages: Array<{ role: string; content: unknown }> };

/** Motor interno ponta a ponta: banco real, histórico real e um OpenRouter falso na rede. */
describe('motor interno', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let redis: Redis;
  let baseUrl: string;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let engine: InternalEngine;
  let server: Server;
  let tenantId: string;
  let agentId: string;

  let sent: Sent[] = [];
  let status = 200;
  let answer = 'Resposta do modelo';
  let toolLoop = false;

  const unique = () => randomBytes(4).toString('hex');
  const env = {
    ENGINE_MAX_OUTPUT_TOKENS: 500,
    ENGINE_MAX_TOOL_ROUNDS: 5,
    ENGINE_DAILY_LIMIT_PER_AGENT: 1000,
    ENGINE_DAILY_LIMIT_PER_TENANT: 5000,
  } as Env;

  const makeEngine = (
    over: Partial<Env> = {},
    toolbox?: ConstructorParameters<typeof InternalEngine>[6],
  ) => {
    const limitedEnv = { ...env, ...over } as Env;
    const database = db as unknown as Database;
    return new InternalEngine(
      database,
      new ConversationHistoryService(new ConversationHistoryRepository(database)),
      new OpenRouterChatClient({ baseUrl, apiKey: 'sk-teste', timeoutMs: 3000, maxAttempts: 1 }),
      new EngineLimits(redis, limitedEnv),
      limitedEnv,
      undefined,
      toolbox,
    );
  };

  const readBody = (req: IncomingMessage) =>
    new Promise<string>((resolve) => {
      let data = '';
      req.on('data', (chunk) => (data += chunk));
      req.on('end', () => resolve(data));
    });

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const body = JSON.parse(await readBody(req)) as Sent;
      sent.push(body);
      const hasImage = body.messages.some(
        (m) =>
          Array.isArray(m.content) &&
          m.content.some((p: { type: string }) => p.type === 'image_url'),
      );
      if (status === 400 && hasImage) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'modelo sem visão' } }));
        return;
      }
      if (toolLoop) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    { id: 'c1', type: 'function', function: { name: 'consulta', arguments: '{}' } },
                  ],
                },
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 2 },
          }),
        );
        return;
      }
      res.writeHead(status === 400 ? 200 : status, { 'content-type': 'application/json' });
      res.end(
        status === 200 || status === 400
          ? JSON.stringify({
              choices: [{ message: { content: answer } }],
              usage: { prompt_tokens: 30, completion_tokens: 7, cost: 0.0002 },
            })
          : JSON.stringify({ error: { message: 'falha' } }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

    [postgres, redisContainer] = await Promise.all([
      new PostgreSqlContainer('postgres:16-alpine').start(),
      new RedisContainer('redis:7-alpine').start(),
    ]);
    redis = new Redis(redisContainer.getConnectionUrl());
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    engine = makeEngine();
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool?.end();
    redis?.disconnect();
    await Promise.all([postgres?.stop(), redisContainer?.stop()]);
  });

  async function newAgent(
    over: Partial<typeof agent.$inferInsert> = {},
    modelOver: Partial<typeof aiModel.$inferInsert> = {},
  ) {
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
    const [model] = await db
      .insert(aiModel)
      .values({
        code: `openai/m-${code}`,
        displayName: 'Interno',
        creditsPerResponse: 1,
        provider: 'openrouter',
        openrouterModelId: `openai/m-${code}`,
        pricePromptUsd: '0.0000004',
        priceCompletionUsd: '0.0000016',
        priceSnapshotAt: new Date(),
        contextLength: 128_000,
        ...modelOver,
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
        behavior: 'Seja objetiva.',
        modelId: model!.id,
        webhookTokenHash: unique(),
        settings: {},
        ...over,
      })
      .returning();
    return { tenantId: t!.id, agentId: a!.id, modelCode: model!.openrouterModelId! };
  }

  const input = (over: Partial<EngineInput> = {}): EngineInput => ({
    engine: 'internal',
    tenantId,
    agentId,
    gptmakerAgentId: null,
    contextId: `${tenantId}:dialogo-1`,
    text: 'Olá',
    attachment: null,
    messageId: `msg-${unique()}`,
    source: 'channel',
    ...over,
  });

  beforeEach(async () => {
    sent = [];
    status = 200;
    answer = 'Resposta do modelo';
    toolLoop = false;
    await redis.flushall();
    ({ tenantId, agentId } = await newAgent());
  });

  it('responde com a mensagem do modelo e os tokens medidos, sem chamar o GPTMaker', async () => {
    const reply = await engine.reply(input());

    expect(reply).toEqual({
      message: 'Resposta do modelo',
      usage: { promptTokens: 30, completionTokens: 7, reportedCostUsd: 0.0002 },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.messages[0]).toMatchObject({ role: 'system' });
    expect(String(sent[0]!.messages[0]!.content)).toContain('Você é Bruna');
    expect(sent[0]!.messages.at(-1)).toEqual({ role: 'user', content: 'Olá' });
  });

  it('a terceira mensagem considera as duas trocas anteriores do mesmo diálogo', async () => {
    await engine.reply(input({ text: 'primeira' }));
    await engine.reply(input({ text: 'segunda' }));
    sent = [];
    await engine.reply(input({ text: 'terceira' }));

    const roles = sent[0]!.messages.map((m) => [m.role, m.content]);
    expect(roles).toEqual([
      ['system', expect.any(String)],
      ['user', 'primeira'],
      ['assistant', 'Resposta do modelo'],
      ['user', 'segunda'],
      ['assistant', 'Resposta do modelo'],
      ['user', 'terceira'],
    ]);
  });

  it('outro diálogo e outro tenant não aparecem no contexto', async () => {
    await engine.reply(input({ text: 'segredo do dialogo 1' }));
    const other = await newAgent();
    await engine.reply(
      input({
        tenantId: other.tenantId,
        agentId: other.agentId,
        contextId: `${tenantId}:dialogo-1`,
      }),
    );
    sent = [];
    await engine.reply(input({ contextId: `${tenantId}:dialogo-2`, text: 'novo diálogo' }));

    expect(JSON.stringify(sent[0]!.messages)).not.toContain('segredo do dialogo 1');
  });

  it('histórico maior que o contexto: ficam as mais recentes', async () => {
    ({ tenantId, agentId } = await newAgent({}, { contextLength: 1200 }));
    const long = 'x'.repeat(600);
    for (let i = 1; i <= 4; i++) await engine.reply(input({ text: `${i} ${long}` }));
    sent = [];
    await engine.reply(input({ text: 'agora' }));

    const users = sent[0]!.messages.filter((m) => m.role === 'user').map((m) => String(m.content));
    expect(users.at(-1)).toBe('agora');
    expect(users.some((u) => u.startsWith('4 '))).toBe(true);
    expect(users.some((u) => u.startsWith('1 '))).toBe(false);
  });

  it('imagem vai como parte multimodal; modelo sem visão cai para só o texto', async () => {
    await engine.reply(
      input({ text: 'o que é isto?', attachment: { kind: 'image', url: 'https://x/img.png' } }),
    );
    expect(sent[0]!.messages.at(-1)!.content).toEqual([
      { type: 'text', text: 'o que é isto?' },
      { type: 'image_url', image_url: { url: 'https://x/img.png' } },
    ]);

    sent = [];
    status = 400;
    const reply = await engine.reply(
      input({ text: 'e esta?', attachment: { kind: 'image', url: 'https://x/img2.png' } }),
    );
    expect(reply?.message).toBe('Resposta do modelo');
    expect(sent).toHaveLength(2);
    expect(sent[1]!.messages.at(-1)).toEqual({ role: 'user', content: 'e esta?' });
  });

  it('áudio sem texto: ignorado, sem chamar o modelo nem gravar histórico', async () => {
    const reply = await engine.reply(
      input({ text: '', attachment: { kind: 'audio', url: 'https://x/a.ogg' } }),
    );
    expect(reply).toBeNull();
    expect(sent).toHaveLength(0);
    expect(
      await db.select().from(conversationMessage).where(eq(conversationMessage.tenantId, tenantId)),
    ).toEqual([]);
  });

  it('assinatura ligada: a resposta sai assinada com o nome do agente', async () => {
    ({ tenantId, agentId } = await newAgent({ settings: { signMessages: true } }));
    const reply = await engine.reply(input());
    expect(reply?.message).toBe('*Bruna:*\nResposta do modelo');
  });

  it('falha do modelo: erro propagado e nada gravado no histórico', async () => {
    status = 503;
    await expect(engine.reply(input())).rejects.toMatchObject({ kind: 'UPSTREAM' });
    expect(
      await db.select().from(conversationMessage).where(eq(conversationMessage.tenantId, tenantId)),
    ).toEqual([]);
  });

  it('modelo que não é do motor interno ou agente de outro tenant: erro permanente de configuração', async () => {
    const other = await newAgent();
    await expect(
      engine.reply(input({ tenantId: other.tenantId })), // agente de um tenant, id do outro
    ).rejects.toBeInstanceOf(EngineError);

    const [gptModel] = await db
      .insert(aiModel)
      .values({ code: `G_${unique()}`, displayName: 'G', creditsPerResponse: 1 })
      .returning();
    await db.update(agent).set({ modelId: gptModel!.id }).where(eq(agent.id, agentId));
    await expect(engine.reply(input())).rejects.toBeInstanceOf(EngineError);
    expect(sent).toHaveLength(0);
  });
  describe('limites de custo', () => {
    const limited = (over: Record<string, unknown>) => newAgent({ settings: over });

    it('limite do agente com transferência: aviso fixo uma vez, sem chamar o modelo, e pede handoff', async () => {
      ({ tenantId, agentId } = await limited({
        maxDailyMessages: 2,
        maxDailyMessagesLimitAction: 'TRANSFER',
      }));
      await engine.reply(input({ text: 'um' }));
      await engine.reply(input({ text: 'dois' }));
      sent = [];

      const third = await engine.reply(input({ text: 'três' }));
      expect(third).toEqual({ message: DAILY_LIMIT_NOTICE, handoff: true, billable: false });
      expect(sent).toHaveLength(0);

      // Mesmo diálogo outra vez: já avisado, silêncio.
      expect(await engine.reply(input({ text: 'quatro' }))).toBeNull();
    });

    it('limite protetivo sem transferência: avisa uma vez e depois silêncio', async () => {
      ({ tenantId, agentId } = await limited({ enabledHumanTransfer: false }));
      const strict = makeEngine({ ENGINE_DAILY_LIMIT_PER_AGENT: 1 });
      await strict.reply(input({ text: 'um' }));
      const second = await strict.reply(input({ text: 'dois' }));
      expect(second).toEqual({ message: DAILY_LIMIT_NOTICE, handoff: false, billable: false });
      expect(await strict.reply(input({ text: 'três' }))).toBeNull();
    });

    it('BLOCK: silêncio sem aviso, por todo o período', async () => {
      ({ tenantId, agentId } = await limited({
        maxDailyMessages: 1,
        maxDailyMessagesLimitAction: 'BLOCK',
      }));
      await engine.reply(input({ text: 'um' }));
      expect(await engine.reply(input({ text: 'dois' }))).toBeNull();
      expect(
        await engine.reply(input({ text: 'três', contextId: `${tenantId}:outro` })),
      ).toBeNull();
    });

    it('bloqueio temporário expira', async () => {
      ({ tenantId, agentId } = await limited({
        maxDailyMessages: 1,
        maxDailyMessagesLimitAction: 'TEMP_BLOCK_30S',
      }));
      await engine.reply(input({ text: 'um' }));
      expect(await engine.reply(input({ text: 'dois' }))).toBeNull();
      expect(await redis.ttl(`engine:block:${agentId}`)).toBeGreaterThan(0);
      expect(await redis.ttl(`engine:block:${agentId}`)).toBeLessThanOrEqual(30);
    });

    it('um agente no limite não afeta outro agente nem outro tenant', async () => {
      const blocked = await limited({ maxDailyMessages: 1, maxDailyMessagesLimitAction: 'BLOCK' });
      const free = await newAgent();
      await engine.reply(
        input({ tenantId: blocked.tenantId, agentId: blocked.agentId, contextId: 'a' }),
      );
      expect(
        await engine.reply(
          input({ tenantId: blocked.tenantId, agentId: blocked.agentId, contextId: 'a' }),
        ),
      ).toBeNull();

      const reply = await engine.reply(
        input({ tenantId: free.tenantId, agentId: free.agentId, contextId: 'b' }),
      );
      expect(reply?.message).toBe('Resposta do modelo');
    });
  });
  it('modelo que pede ferramenta sem parar: para no teto de ciclos com erro permanente', async () => {
    toolLoop = true;
    const toolbox = {
      definitions: async () => [
        { type: 'function' as const, function: { name: 'consulta', parameters: {} } },
      ],
      run: async () => 'resultado',
    };
    const capped = makeEngine({ ENGINE_MAX_TOOL_ROUNDS: 2 }, toolbox);

    await expect(capped.reply(input())).rejects.toBeInstanceOf(EngineError);
    // 1 chamada inicial + 2 ciclos de ferramenta.
    expect(sent).toHaveLength(3);
    expect(sent[0]).toMatchObject({ max_tokens: 500 });
    expect(
      await db.select().from(conversationMessage).where(eq(conversationMessage.tenantId, tenantId)),
    ).toEqual([]);
  });

  describe('limite e retentativa', () => {
    it('falhas do modelo na mesma mensagem não gastam o limite diário', async () => {
      ({ tenantId, agentId } = await newAgent({
        settings: { maxDailyMessages: 2, maxDailyMessagesLimitAction: 'TRANSFER' },
      }));
      status = 503;
      for (let i = 0; i < 3; i++) {
        await expect(engine.reply(input({ messageId: 'A' }))).rejects.toBeTruthy();
      }
      status = 200;
      expect((await engine.reply(input({ messageId: 'A' })))?.message).toBe('Resposta do modelo');
      expect((await engine.reply(input({ messageId: 'B' })))?.message).toBe('Resposta do modelo');
      expect((await engine.reply(input({ messageId: 'C' })))?.billable).toBe(false);
    });

    it('retentativa da mensagem que levou o aviso refaz o aviso; outra mensagem fica em silêncio', async () => {
      ({ tenantId, agentId } = await newAgent({
        settings: { maxDailyMessages: 1, maxDailyMessagesLimitAction: 'TRANSFER' },
      }));
      await engine.reply(input({ messageId: 'A' }));
      const first = await engine.reply(input({ messageId: 'B' }));
      const retry = await engine.reply(input({ messageId: 'B' }));
      expect(first).toEqual({ message: DAILY_LIMIT_NOTICE, handoff: true, billable: false });
      expect(retry).toEqual(first);
      expect(await engine.reply(input({ messageId: 'C' }))).toBeNull();
    });
  });
});
