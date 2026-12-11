import { randomBytes, randomUUID } from 'node:crypto';
import type { IntentionInput } from '@gptmaker/contracts';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, StartedRedisContainer } from '@testcontainers/redis';
import { eq } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import Redis from 'ioredis';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../../src/config/env';
import { AgentEvents } from '../../src/modules/agents/agent-events';
import { AgentRepository } from '../../src/modules/agents/agent.repository';
import { GptMakerClient } from '../../src/modules/gptmaker/gptmaker.client';
import { GptMakerResilience } from '../../src/modules/gptmaker/gptmaker.resilience';
import { IntentionService } from '../../src/modules/intentions/intention.service';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { WireMock } from '../support/wiremock';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, agentIntention, aiModel, tenant } = schema;
const REMOTE_AGENT = 'gm-agent-int';
const LIST = `/v2/agent/${REMOTE_AGENT}/intentions`;

// Intenções do agente (spec agent-intentions; tarefas 17.2 a 17.4).
describe('serviço de intenções', () => {
  let postgres: StartedPostgreSqlContainer;
  let redisContainer: StartedRedisContainer;
  let wiremock: WireMock;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let redis: Redis;
  let events: AgentEvents;
  let service: IntentionService;
  let tenantId: string;
  let agentId: string;
  let modelId: string;

  const errorOf = (promise: Promise<unknown>) =>
    promise.catch((error: { code?: string }) => error.code ?? error);

  const form = (extra: Partial<IntentionInput> = {}): IntentionInput => ({
    name: 'Consultar cotação',
    whenToUse: 'Quando o cliente pedir a cotação de uma moeda',
    fields: [
      { name: 'Moeda', description: 'Sigla da moeda: USD ou EUR', type: 'STRING', required: true },
    ],
    httpMethod: 'GET',
    url: 'https://economia.awesomeapi.com.br/json/last/{{moeda}}',
    headers: [{ name: 'X-Api-Key', value: 'chave-secreta' }],
    params: [{ name: 'formato', value: 'json' }],
    body: null,
    autoGenerateParams: false,
    autoGenerateBody: false,
    responseMode: 'API',
    instructions: null,
    active: true,
    ...extra,
  });

  async function stubList(items: Array<{ id: string; description: string }>) {
    await wiremock.stub({
      request: { method: 'GET', urlPath: LIST },
      response: { status: 200, jsonBody: { data: items, count: items.length } },
    });
  }

  async function stubWrite(method: 'POST' | 'PUT' | 'DELETE', urlPath: string, status = 200) {
    await wiremock.stub({
      request: { method, urlPath },
      response:
        status === 200
          ? { status, jsonBody: { success: true } }
          : { status, jsonBody: { error: 'recusado' } },
    });
  }

  beforeAll(async () => {
    [postgres, redisContainer, wiremock] = await Promise.all([
      new PostgreSqlContainer(POSTGRES_IMAGE).start(),
      new RedisContainer('redis:7-alpine').start(),
      WireMock.start(),
    ]);
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    redis = new Redis(redisContainer.getConnectionUrl());
    const client = new GptMakerClient(
      {
        baseUrl: `${wiremock.baseUrl}/v2`,
        token: 't',
        workspaceId: 'ws',
        timeoutMs: 5000,
        conversationTimeoutMs: 5000,
      },
      new GptMakerResilience({
        maxAttempts: 1,
        breakerThreshold: 50,
        halfOpenAfterMs: 1000,
        beforeAttempt: async () => {},
      }),
    );
    events = new AgentEvents();
    service = new IntentionService(new AgentRepository(db), client, events, db, redis, {
      API_PUBLIC_URL: 'https://app.exemplo.com',
    } as Env);
    service.onModuleInit();
    const [model] = await db
      .insert(aiModel)
      .values({ code: 'GPT_5_MINI', displayName: 'GPT-5 Mini', creditsPerResponse: 1 })
      .returning();
    modelId = model!.id;
  });

  beforeEach(async () => {
    await wiremock.reset();
    await redis.flushall();
    await db.delete(agentIntention);
    await db.delete(agent);
    const code = randomBytes(3).toString('hex');
    const [t] = await db
      .insert(tenant)
      .values({ installationId: code, memberId: code, domain: `${code}.b24.com`, tenantCode: code })
      .returning();
    tenantId = t!.id;
    const [a] = await db
      .insert(agent)
      .values({
        tenantId,
        gptmakerAgentId: REMOTE_AGENT,
        name: 'Ana',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId,
        webhookTokenHash: randomUUID(),
      })
      .returning();
    agentId = a!.id;
  });

  afterAll(async () => {
    redis?.disconnect();
    await pool?.end();
    await Promise.all([postgres?.stop(), redisContainer?.stop(), wiremock?.stop()]);
  });

  it('cria no GPTMaker com o corpo certo, acha o id pela listagem e cifra o cabeçalho', async () => {
    await stubWrite('POST', LIST);
    await stubList([
      { id: 'outra', description: 'Outra intenção' },
      { id: 'int-1', description: 'consultar cotação' },
    ]);

    const view = await service.create(tenantId, agentId, form());
    expect(view).toMatchObject({
      name: 'Consultar cotação',
      synced: true,
      fields: [{ name: 'Moeda', jsonName: 'moeda', type: 'STRING', required: true }],
      headers: [{ name: 'X-Api-Key', hasValue: true }],
    });
    expect(JSON.stringify(view)).not.toContain('chave-secreta');

    expect(await wiremock.bodies('POST', LIST)).toEqual([
      {
        description: 'Consultar cotação',
        details: 'Quando o cliente pedir a cotação de uma moeda',
        manualOutput: false,
        type: 'WEBHOOK',
        httpMethod: 'GET',
        url: 'https://economia.awesomeapi.com.br/json/last/{{moeda}}',
        fields: [
          {
            name: 'Moeda',
            jsonName: 'moeda',
            description: 'Sigla da moeda: USD ou EUR',
            type: 'STRING',
            required: true,
          },
        ],
        headers: [{ name: 'X-Api-Key', value: 'chave-secreta' }],
        params: [{ name: 'formato', value: 'json' }],
        autoGenerateParams: false,
        autoGenerateBody: false,
        preprocessingMessage: 'DISABLED',
        active: true,
      },
    ]);
    const [row] = await db.select().from(agentIntention);
    expect(row).toMatchObject({ gptmakerIntentionId: 'int-1' });
    expect(row!.headers[0]!.valueEncrypted).not.toContain('chave-secreta');

    expect(
      await errorOf(service.create(tenantId, agentId, form({ name: ' CONSULTAR cotação ' }))),
    ).toBe('INTENTION_NAME_TAKEN');
  });

  it('edita mantendo o segredo do cabeçalho quando o valor não é reenviado', async () => {
    await stubWrite('POST', LIST);
    await stubList([{ id: 'int-1', description: 'Consultar cotação' }]);
    const created = await service.create(tenantId, agentId, form());
    await stubWrite('PUT', '/v2/intention/int-1');

    const updated = await service.update(
      tenantId,
      agentId,
      created.id,
      form({
        httpMethod: 'POST',
        body: '{"moeda": "{{moeda}}", "quantidade": 1}',
        headers: [{ name: 'X-Api-Key', value: null }],
        responseMode: 'INSTRUCTIONS',
        instructions: 'Responda só o valor de compra',
      }),
    );
    expect(updated).toMatchObject({ httpMethod: 'POST', responseMode: 'INSTRUCTIONS' });
    expect(await wiremock.bodies('PUT', '/v2/intention/int-1')).toEqual([
      expect.objectContaining({
        id: 'int-1',
        httpMethod: 'POST',
        requestBody: '{"moeda": "{{moeda}}", "quantidade": 1}',
        manualOutput: true,
        instructions: 'Responda só o valor de compra',
        headers: [{ name: 'X-Api-Key', value: 'chave-secreta' }],
      }),
    ]);
  });

  it('sem o id na hora da criação: fica pendente e a listagem seguinte localiza', async () => {
    await stubWrite('POST', LIST);
    await stubList([]);
    const created = await service.create(tenantId, agentId, form());
    expect(created.synced).toBe(false);

    await stubList([{ id: 'int-tarde', description: 'Consultar cotação' }]);
    expect(await service.list(tenantId, agentId)).toEqual([
      expect.objectContaining({ id: created.id, synced: true }),
    ]);
  });

  it('GPTMaker recusa: nada fica gravado', async () => {
    await stubWrite('POST', LIST, 400);
    expect(await errorOf(service.create(tenantId, agentId, form()))).toBe('GPTMAKER_REJECTED');
    expect(await db.select().from(agentIntention)).toEqual([]);
  });

  it('GPTMaker não consegue treinar (500 "Fail on train assistant."): recusa clara, nada gravado', async () => {
    await wiremock.stub({
      request: { method: 'POST', urlPath: LIST },
      response: { status: 500, jsonBody: { error: 'Fail on train assistant.' } },
    });
    expect(await errorOf(service.create(tenantId, agentId, form()))).toBe('GPTMAKER_TRAIN_FAILED');
    expect(await db.select().from(agentIntention)).toEqual([]);
  });

  it('remove (ausente no GPTMaker conta como removida); agente removido leva as intenções', async () => {
    await stubWrite('POST', LIST);
    await stubList([
      { id: 'int-1', description: 'Consultar cotação' },
      { id: 'int-2', description: 'Segunda via' },
    ]);
    const first = await service.create(tenantId, agentId, form());
    await service.create(tenantId, agentId, form({ name: 'Segunda via' }));

    await stubWrite('DELETE', '/v2/intention/int-1', 404);
    await service.remove(tenantId, agentId, first.id);
    expect((await service.list(tenantId, agentId)).map((i) => i.name)).toEqual(['Segunda via']);

    await events.emit({ agentId, tenantId, kind: 'removed' });
    const rows = await db.select().from(agentIntention).where(eq(agentIntention.agentId, agentId));
    expect(rows.every((row) => row.deletedAt !== null)).toBe(true);
  });

  it('Ação no Bitrix24: aponta para o app com token próprio, mantido nas edições', async () => {
    await stubWrite('POST', LIST);
    await stubList([{ id: 'int-bx', description: 'Registrar pedido' }]);
    const created = await service.create(
      tenantId,
      agentId,
      form({
        kind: 'BITRIX',
        name: 'Registrar pedido',
        url: '',
        headers: [],
        params: [],
        actions: [
          {
            type: 'CREATE_LEAD',
            config: { fields: { TITLE: 'Pedido de {{fields.moeda}}' } },
          },
        ],
      }),
    );
    expect(created).toMatchObject({ kind: 'BITRIX', synced: true, headers: [], url: '' });
    const [sent] = (await wiremock.bodies('POST', LIST)) as Array<Record<string, unknown>>;
    expect(sent).toMatchObject({
      httpMethod: 'POST',
      url: `https://app.exemplo.com/gptmaker/intentions/${created.id}`,
      autoGenerateBody: false,
    });
    expect(JSON.parse(sent!.requestBody as string)).toEqual({
      fields: { moeda: '{{moeda}}' },
      chat: '{{chat_id}}',
      contact: { name: '{{contact_name}}', phone: '{{contact_phone}}' },
    });
    const token = (sent!.headers as Array<{ name: string; value: string }>)[0]!;
    expect(token.name).toBe('X-Intention-Token');
    expect(token.value.length).toBeGreaterThan(30);

    await stubWrite('PUT', '/v2/intention/int-bx');
    await service.update(
      tenantId,
      agentId,
      created.id,
      form({
        kind: 'BITRIX',
        name: 'Registrar pedido',
        url: '',
        headers: [],
        params: [],
        whenToUse: 'Quando o cliente quiser fazer um pedido',
        actions: [{ type: 'TIMELINE_COMMENT', config: { text: 'Pedido: {{fields.moeda}}' } }],
      }),
    );
    const [updated] = (await wiremock.bodies('PUT', '/v2/intention/int-bx')) as Array<{
      headers: Array<{ value: string }>;
    }>;
    expect(updated!.headers[0]!.value).toBe(token.value);
  });

  it('resposta atual do GPTMaker ({ id } ao criar, { tenant } ao editar): usa o id e não lista', async () => {
    await wiremock.stub({
      request: { method: 'POST', urlPath: LIST },
      response: { status: 200, jsonBody: { id: 'int-novo', tenant: 'tn' } },
    });
    await wiremock.stub({
      request: { method: 'PUT', urlPath: '/v2/intention/int-novo' },
      response: { status: 200, jsonBody: { tenant: 'tn' } },
    });

    const created = await service.create(
      tenantId,
      agentId,
      form({ fields: [{ name: 'Moeda', type: 'STRING', required: true }] }),
    );
    expect(created).toMatchObject({ synced: true, fields: [{ name: 'Moeda', description: '' }] });
    expect(await wiremock.bodies('GET', LIST)).toEqual([]);
    // Sem descrição, o nome orienta o agente.
    expect(await wiremock.bodies('POST', LIST)).toEqual([
      expect.objectContaining({
        fields: [expect.objectContaining({ name: 'Moeda', description: 'Moeda' })],
      }),
    ]);

    const updated = await service.update(
      tenantId,
      agentId,
      created.id,
      form({ fields: [], url: 'https://api.exemplo.com/cotacao' }),
    );
    expect(updated.fields).toEqual([]);
  });

  it('intenção gerada pela função: tela não edita nem remove; nome não se repete', async () => {
    const [row] = await db
      .insert(agentIntention)
      .values({
        tenantId,
        agentId,
        gptmakerIntentionId: 'int-func',
        kind: 'WEBHOOK',
        name: 'Registrar dúvida',
        whenToUse: 'Quando não souber',
        httpMethod: 'POST',
        url: 'https://app.exemplo.com/x',
        responseMode: 'API',
        managed: true,
      })
      .returning();

    expect(await errorOf(service.update(tenantId, agentId, row!.id, form()))).toBe(
      'INTENTION_MANAGED_BY_FUNCTION',
    );
    expect(await errorOf(service.remove(tenantId, agentId, row!.id))).toBe(
      'INTENTION_MANAGED_BY_FUNCTION',
    );
    expect(
      await errorOf(service.create(tenantId, agentId, form({ name: 'registrar dúvida' }))),
    ).toBe('INTENTION_NAME_TAKEN');
    expect((await service.list(tenantId, agentId))[0]).toMatchObject({ managed: true });
    expect(await wiremock.unmatched()).toEqual([]);
  });

  it('agente de outro tenant responde como inexistente', async () => {
    expect(await errorOf(service.list(randomUUID(), agentId))).toBe('AGENT_NOT_FOUND');
  });
  // Agente de motor interno (spec agent-intentions, design D7 de `motor-intencoes-crm`): sem espelho
  // no GPTMaker, tudo fica só no banco.
  describe('agente de motor interno (sem espelho no GPTMaker)', () => {
    let localId: string;

    beforeEach(async () => {
      const [a] = await db
        .insert(agent)
        .values({
          tenantId,
          gptmakerAgentId: null,
          name: 'Bruna',
          type: 'SUPPORT',
          communicationType: 'NORMAL',
          modelId,
          webhookTokenHash: randomUUID(),
        })
        .returning();
      localId = a!.id;
    });

    const noGptMakerCall = async () => expect(await wiremock.unmatched()).toEqual([]);

    it('cria, lista, edita, desativa e apaga sem chamar o GPTMaker', async () => {
      const created = await service.create(tenantId, localId, form());
      expect(created).toMatchObject({ name: 'Consultar cotação', active: true, synced: true });
      // Cabeçalho cifrado no banco, como no caminho do GPTMaker.
      const [stored] = await db
        .select()
        .from(agentIntention)
        .where(eq(agentIntention.id, created.id));
      expect(stored!.gptmakerIntentionId).toBeNull();
      expect(stored!.headers[0]!.valueEncrypted).toMatch(/^v1:/);
      expect(JSON.stringify(stored)).not.toContain('chave-secreta');

      expect(await service.list(tenantId, localId)).toHaveLength(1);

      const edited = await service.update(
        tenantId,
        localId,
        created.id,
        form({ name: 'Cotação do dólar', headers: [{ name: 'X-Api-Key', value: null }] }),
      );
      expect(edited.name).toBe('Cotação do dólar');
      const [kept] = await db
        .select()
        .from(agentIntention)
        .where(eq(agentIntention.id, created.id));
      expect(kept!.headers[0]!.valueEncrypted).toBe(stored!.headers[0]!.valueEncrypted);

      const off = await service.update(tenantId, localId, created.id, form({ active: false }));
      expect(off.active).toBe(false);

      await service.remove(tenantId, localId, created.id);
      expect(await service.list(tenantId, localId)).toEqual([]);
      await noGptMakerCall();
    });

    it('ação no Bitrix24: guarda o token local e as ações, sem publicar', async () => {
      const created = await service.create(
        tenantId,
        localId,
        form({
          kind: 'BITRIX',
          actions: [{ type: 'CREATE_LEAD', config: { fields: { TITLE: 'Pedido' } } }],
        } as Partial<IntentionInput>),
      );
      expect(created).toMatchObject({ kind: 'BITRIX', synced: true });
      await noGptMakerCall();
    });

    it('mantém nome reservado e nome repetido recusados', async () => {
      expect(
        await errorOf(
          service.create(tenantId, localId, form({ name: 'Consultar cliente no CRM' })),
        ),
      ).toBe('INTENTION_NAME_RESERVED');
      await service.create(tenantId, localId, form());
      expect(
        await errorOf(service.create(tenantId, localId, form({ name: 'CONSULTAR COTAÇÃO' }))),
      ).toBe('INTENTION_NAME_TAKEN');
      await noGptMakerCall();
    });

    it('mantém os limites de campo do formulário', async () => {
      const long = form({
        fields: [{ name: 'Moeda', description: 'x'.repeat(300), type: 'STRING', required: true }],
      });
      await expect(service.create(tenantId, localId, long)).rejects.toThrow();
      expect(await service.list(tenantId, localId)).toEqual([]);
    });

    it('a mesma intenção em outro agente do tenant não conflita; entre tenants responde 404', async () => {
      const created = await service.create(tenantId, localId, form());
      const other = randomUUID();
      const attempts = [
        () => service.list(other, localId),
        () => service.create(other, localId, form({ name: 'Outra' })),
        () => service.update(other, localId, created.id, form()),
        () => service.remove(other, localId, created.id),
      ];
      for (const attempt of attempts) {
        expect(await errorOf(attempt())).toBe('AGENT_NOT_FOUND');
      }
      // Id de intenção de outro agente também responde como inexistente.
      const remote = await service.list(tenantId, agentId);
      expect(remote).toEqual([]);
      expect(await errorOf(service.update(tenantId, agentId, created.id, form()))).toBe(
        'INTENTION_NOT_FOUND',
      );
      await noGptMakerCall();
    });

    it('intenção gerada pela função: a tela não edita nem remove, a publicação sim', async () => {
      const created = await service.create(tenantId, localId, form(), { managed: true });
      expect(await errorOf(service.update(tenantId, localId, created.id, form()))).toBe(
        'INTENTION_MANAGED_BY_FUNCTION',
      );
      expect(await errorOf(service.remove(tenantId, localId, created.id))).toBe(
        'INTENTION_MANAGED_BY_FUNCTION',
      );
      await service.remove(tenantId, localId, created.id, { managed: true });
      expect(await service.list(tenantId, localId)).toEqual([]);
    });

    describe('modelo sem ferramentas (spec agent-engine-tools)', () => {
      const withModel = async (supportsTools: boolean | null) => {
        const code = `openai/modelo-${randomBytes(3).toString('hex')}`;
        const [model] = await db
          .insert(aiModel)
          .values({
            code,
            displayName: 'Interno',
            creditsPerResponse: 1,
            provider: 'openrouter',
            openrouterModelId: code,
            pricePromptUsd: '0.0000004',
            priceCompletionUsd: '0.0000016',
            priceSnapshotAt: new Date(),
            supportsTools,
          })
          .returning();
        await db.update(agent).set({ modelId: model!.id }).where(eq(agent.id, localId));
      };

      it('recusa criar intenção ativa', async () => {
        await withModel(false);
        expect(await errorOf(service.create(tenantId, localId, form()))).toBe('MODEL_LACKS_TOOLS');
        expect(await service.list(tenantId, localId)).toEqual([]);
      });

      it('aceita criar e editar intenção inativa', async () => {
        await withModel(false);
        const created = await service.create(tenantId, localId, form({ active: false }));
        const edited = await service.update(
          tenantId,
          localId,
          created.id,
          form({ active: false, whenToUse: 'Quando pedirem outra coisa' }),
        );
        expect(edited.active).toBe(false);
      });

      it('recusa ativar intenção inativa e ela continua inativa', async () => {
        await withModel(null);
        const created = await service.create(tenantId, localId, form({ active: false }));
        await withModel(false);

        expect(await errorOf(service.update(tenantId, localId, created.id, form()))).toBe(
          'MODEL_LACKS_TOOLS',
        );
        const [row] = await db
          .select()
          .from(agentIntention)
          .where(eq(agentIntention.id, created.id));
        expect(row!.active).toBe(false);
      });

      it('capacidade desconhecida (null) aceita intenção ativa', async () => {
        await withModel(null);
        expect(await service.create(tenantId, localId, form())).toMatchObject({ active: true });
      });

      it('editar intenção que já estava ativa não é recusado', async () => {
        await withModel(null);
        const created = await service.create(tenantId, localId, form());
        await withModel(false);
        const edited = await service.update(
          tenantId,
          localId,
          created.id,
          form({ whenToUse: 'Texto novo' }),
        );
        expect(edited.whenToUse).toBe('Texto novo');
      });
    });

    it('agente do GPTMaker continua indo ao GPTMaker (não pega o ramo local)', async () => {
      await stubList([]);
      await stubWrite('POST', LIST);
      // Sem o id na resposta nem na listagem: a intenção fica pendente, mas a chamada foi feita.
      const created = await service.create(tenantId, agentId, form());
      expect(created.synced).toBe(false);
      expect((await wiremock.unmatched()).length).toBe(0);
    });
  });
});
