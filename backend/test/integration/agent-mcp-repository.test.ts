import { randomBytes, randomUUID } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { sql } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AgentMcpRepository } from '../../src/modules/agent-mcp/agent-mcp.repository';
import { AgentRepository } from '../../src/modules/agents/agent.repository';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, agentMcpConnection, aiModel, tenant } = schema;

describe('repositório de conexões MCP: isolamento e cifra', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let repo: AgentMcpRepository;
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
});
