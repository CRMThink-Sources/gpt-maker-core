import { randomBytes, randomUUID } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { sql } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgentMcpOAuthRepository } from '../../src/modules/agent-mcp/agent-mcp-oauth.repository';
import { hashState } from '../../src/modules/agent-mcp/mcp-oauth.provider';
import { AgentMcpRepository } from '../../src/modules/agent-mcp/agent-mcp.repository';
import { AgentRepository } from '../../src/modules/agents/agent.repository';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, agentMcpConnection, agentMcpOauth, aiModel, tenant } = schema;

describe('repositório de conexões MCP: isolamento e cifra', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let repo: AgentMcpRepository;
  let oauth: AgentMcpOAuthRepository;
  let agents: AgentRepository;
  let modelId: string;
  let tenantA: string;
  let tenantB: string;
  let agentA: string;

  async function newTenant(): Promise<string> {
    const code = randomBytes(4).toString('hex');
    const [row] = await db
      .insert(tenant)
      .values({
        installationId: code,
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
      })
      .returning();
    return row!.id;
  }

  const newAgent = async (tenantId: string) =>
    (
      await agents.insert(tenantId, {
        gptmakerAgentId: `gm-${randomUUID()}`,
        name: 'Bot',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId,
        webhookTokenHash: randomUUID(),
      })
    ).id;

  const values = () => ({
    gptmakerMcpId: 'mcp-1',
    name: 'ERP',
    description: 'Pedidos',
    url: 'https://mcp.exemplo.com/mcp',
    urlType: 'STREAMABLEHTTP' as const,
    authType: 'HEADERS' as const,
    headersEncrypted: JSON.stringify({ Authorization: 'Bearer segredo-123' }),
    status: 'CONNECTED' as const,
  });

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    repo = new AgentMcpRepository(db);
    oauth = new AgentMcpOAuthRepository(db);
    agents = new AgentRepository(db);
    const [model] = await db
      .insert(aiModel)
      .values({ code: 'GPT_5_MINI', displayName: 'GPT-5 Mini', creditsPerResponse: 1 })
      .returning();
    modelId = model!.id;
  });

  beforeEach(async () => {
    await db.delete(agentMcpConnection);
    await db.delete(agent);
    [tenantA, tenantB] = await Promise.all([newTenant(), newTenant()]);
    agentA = await newAgent(tenantA);
  });

  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  it('grava o cabeçalho cifrado e o lê em claro pela aplicação', async () => {
    const row = await repo.insert(tenantA, agentA, values());
    const raw = await db.execute(
      sql`select headers_encrypted as h from agent_mcp_connection where id = ${row.id}`,
    );
    expect(String(raw.rows[0]?.h)).not.toContain('segredo-123');
    expect((await repo.find(tenantA, agentA, row.id))?.headersEncrypted).toContain('segredo-123');
  });

  it('outro tenant não lista, não lê, não altera e não apaga', async () => {
    const row = await repo.insert(tenantA, agentA, values());

    expect(await repo.list(tenantB, agentA)).toEqual([]);
    expect(await repo.find(tenantB, agentA, row.id)).toBeUndefined();
    expect(await repo.update(tenantB, agentA, row.id, { name: 'invasor' })).toBeUndefined();
    await repo.delete(tenantB, agentA, row.id);

    expect((await repo.find(tenantA, agentA, row.id))?.name).toBe('ERP');
  });

  it('id que não é uuid não é encontrado', async () => {
    expect(await repo.find(tenantA, agentA, 'x')).toBeUndefined();
  });

  it('agente removido apaga as conexões e os segredos', async () => {
    await repo.insert(tenantA, agentA, values());
    await repo.deleteByAgent(tenantB, agentA);
    expect(await repo.list(tenantA, agentA)).toHaveLength(1);
    await repo.deleteByAgent(tenantA, agentA);
    expect(await repo.list(tenantA, agentA)).toEqual([]);
  });

  it('conexão local (sem id no GPTMaker) guarda a foto das ferramentas e se acha por id só no tenant', async () => {
    const row = await repo.insert(tenantA, agentA, {
      ...values(),
      gptmakerMcpId: null,
      toolsSnapshot: [{ name: 'consultar', description: 'x', inputSchema: {}, notice: null }],
      toolsTruncated: true,
    });

    expect((await repo.findById(tenantA, row.id))?.toolsSnapshot).toHaveLength(1);
    expect((await repo.findById(tenantA, row.id))?.toolsTruncated).toBe(true);
    expect(await repo.findById(tenantB, row.id)).toBeUndefined();
    expect(await repo.findById(tenantA, 'x')).toBeUndefined();
  });

  describe('OAuth (agent_mcp_oauth)', () => {
    const newOAuthRow = async (tenantId = tenantA, agentId = agentA) => {
      const conn = await repo.insert(tenantId, agentId, {
        ...values(),
        gptmakerMcpId: null,
        authType: 'OAUTH',
        status: 'PENDING_AUTH',
      });
      await oauth.ensure(tenantId, conn.id);
      return conn;
    };
    const future = () => new Date(Date.now() + 30 * 60_000);

    it('ensure é idempotente: uma linha por conexão', async () => {
      const conn = await newOAuthRow();
      await oauth.ensure(tenantA, conn.id);

      const rows = await db.select().from(agentMcpOauth);
      expect(rows).toHaveLength(1);
    });

    it('tokens, cliente e verificador saem cifrados do banco', async () => {
      const conn = await newOAuthRow();
      await oauth.patch(tenantA, conn.id, {
        tokensEncrypted: '{"access_token":"acc-segredo"}',
        clientInfoEncrypted: '{"client_id":"cli-segredo"}',
        codeVerifierEncrypted: 'verificador-segredo',
      });

      const raw = await db.execute(
        sql`select tokens_encrypted t, client_info_encrypted c, code_verifier_encrypted v from agent_mcp_oauth`,
      );
      const dump = JSON.stringify(raw.rows);
      expect(dump).not.toContain('acc-segredo');
      expect(dump).not.toContain('cli-segredo');
      expect(dump).not.toContain('verificador-segredo');
      expect((await oauth.find(tenantA, conn.id))?.tokensEncrypted).toContain('acc-segredo');
    });

    it('retornos simultâneos com o mesmo state: só um consome', async () => {
      const conn = await newOAuthRow();
      await oauth.patch(tenantA, conn.id, {
        stateHash: hashState('estado-1'),
        stateExpiresAt: future(),
        consumed: false,
      });

      const results = await Promise.all(
        Array.from({ length: 8 }, () => oauth.consumeState(hashState('estado-1'))),
      );

      expect(results.filter(Boolean)).toHaveLength(1);
      expect(results.find(Boolean)).toMatchObject({ tenantId: tenantA, connectionId: conn.id });
    });

    it('state expirado ou desconhecido não é consumido', async () => {
      const conn = await newOAuthRow();
      await oauth.patch(tenantA, conn.id, {
        stateHash: hashState('velho'),
        stateExpiresAt: new Date(Date.now() - 1000),
        consumed: false,
      });

      expect(await oauth.consumeState(hashState('velho'))).toBeUndefined();
      expect(await oauth.consumeState(hashState('nunca-existiu'))).toBeUndefined();
    });

    it('outro tenant não lê nem altera o estado da conexão', async () => {
      const conn = await newOAuthRow();

      expect(await oauth.find(tenantB, conn.id)).toBeUndefined();
      await oauth.patch(tenantB, conn.id, { tokensEncrypted: 'invasor' });
      await oauth.deleteByConnection(tenantB, conn.id);

      const mine = await oauth.find(tenantA, conn.id);
      expect(mine).toBeDefined();
      expect(mine?.tokensEncrypted).toBeNull();
    });

    it('clearFlow apaga verificador e state, mas mantém tokens e cliente', async () => {
      const conn = await newOAuthRow();
      await oauth.patch(tenantA, conn.id, {
        tokensEncrypted: 'tok',
        clientInfoEncrypted: 'cli',
        codeVerifierEncrypted: 'ver',
        stateHash: hashState('e'),
        stateExpiresAt: future(),
      });

      await oauth.clearFlow(tenantA, conn.id);

      expect(await oauth.find(tenantA, conn.id)).toMatchObject({
        tokensEncrypted: 'tok',
        clientInfoEncrypted: 'cli',
        codeVerifierEncrypted: null,
        stateHash: null,
      });
    });

    it('limpeza do worker descarta só os fluxos vencidos', async () => {
      const old = await newOAuthRow();
      const fresh = await newOAuthRow();
      await oauth.patch(tenantA, old.id, {
        stateHash: hashState('a'),
        stateExpiresAt: new Date(Date.now() - 1000),
        codeVerifierEncrypted: 'ver-a',
        tokensEncrypted: 'tok-a',
      });
      await oauth.patch(tenantA, fresh.id, {
        stateHash: hashState('b'),
        stateExpiresAt: future(),
        codeVerifierEncrypted: 'ver-b',
      });

      expect(await oauth.clearExpiredFlows()).toBe(1);

      expect(await oauth.find(tenantA, old.id)).toMatchObject({
        stateHash: null,
        codeVerifierEncrypted: null,
        tokensEncrypted: 'tok-a',
      });
      expect((await oauth.find(tenantA, fresh.id))?.codeVerifierEncrypted).toBe('ver-b');
    });

    it('apagar a conexão ou o agente leva os tokens junto', async () => {
      const conn = await newOAuthRow();
      await oauth.patch(tenantA, conn.id, { tokensEncrypted: 'tok' });
      await repo.delete(tenantA, agentA, conn.id);
      expect(await db.select().from(agentMcpOauth)).toHaveLength(0);

      await newOAuthRow();
      await repo.deleteByAgent(tenantA, agentA);
      expect(await db.select().from(agentMcpOauth)).toHaveLength(0);
    });

    it('state repetido em duas conexões é recusado pelo índice único', async () => {
      const a = await newOAuthRow();
      const agentA2 = await newAgent(tenantA);
      const b = await newOAuthRow(tenantA, agentA2);
      const hash = hashState('igual');
      await oauth.patch(tenantA, a.id, { stateHash: hash, stateExpiresAt: future() });

      await expect(
        oauth.patch(tenantA, b.id, { stateHash: hash, stateExpiresAt: future() }),
      ).rejects.toThrow();
    });
  });
});
