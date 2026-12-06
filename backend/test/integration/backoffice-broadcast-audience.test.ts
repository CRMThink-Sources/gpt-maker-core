import { randomBytes, randomUUID } from 'node:crypto';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BroadcastAudienceService } from '../../src/modules/backoffice/broadcast-audience.service';
import { configureFieldCipher } from '../../src/shared/crypto/field-cipher';
import { runMigrations } from '../../src/shared/database/migrate';
import * as schema from '../../src/shared/database/schema/index';
import { testPool } from '../support/postgres';
import { POSTGRES_IMAGE } from '../support/postgres-image';

const { agent, aiModel, messageLog, subscriptionState, tenant, tenantBalance } = schema;

const DAY_MS = 86_400_000;

type Filter = Parameters<BroadcastAudienceService['preview']>[0];

// Público das campanhas do backoffice (spec backoffice-broadcast-notifications, "Público por filtro").
describe('backoffice: público das campanhas', () => {
  let postgres: StartedPostgreSqlContainer;
  let pool: Pool;
  let db: NodePgDatabase<typeof schema>;
  let service: BroadcastAudienceService;
  let modelId: string;

  async function newTenant(
    overrides: Partial<typeof tenant.$inferInsert> & { installedDaysAgo?: number } = {},
  ) {
    const { installedDaysAgo = 10, ...rest } = overrides;
    const code = randomBytes(4).toString('hex');
    const [row] = await db
      .insert(tenant)
      .values({
        installationId: code,
        memberId: code,
        domain: `${code}.bitrix24.com.br`,
        tenantCode: code,
        installedAt: new Date(Date.now() - installedDaysAgo * DAY_MS),
        ...rest,
      })
      .returning();
    return row!;
  }

  const subscribe = (tenantId: string, status: typeof subscriptionState.$inferInsert.status) =>
    db.insert(subscriptionState).values({
      tenantId,
      subscriptionId: randomUUID(),
      status,
      modality: 'manual',
      version: 1,
    });

  async function newAgent(tenantId: string, status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE') {
    const [row] = await db
      .insert(agent)
      .values({
        tenantId,
        gptmakerAgentId: `gm-${randomUUID()}`,
        name: 'Agente',
        type: 'SUPPORT',
        communicationType: 'NORMAL',
        modelId,
        status,
        webhookTokenHash: randomUUID(),
      })
      .returning();
    return row!;
  }

  async function message(tenantId: string, agentId: string, daysAgo: number) {
    await db.insert(messageLog).values({
      tenantId,
      agentId,
      dialogId: 'chat',
      bitrixMessageId: randomUUID(),
      direction: 'IN',
      status: 'RESPONDED',
      createdAt: new Date(Date.now() - daysAgo * DAY_MS),
    });
  }

  /** Ids do público restritos aos portais do caso (o banco é compartilhado entre os casos). */
  async function audience(filter: Filter, of: string[]) {
    const { tenants } = await service.preview(filter);
    return tenants
      .map((t) => t.id)
      .filter((id) => of.includes(id))
      .sort();
  }

  beforeAll(async () => {
    postgres = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    configureFieldCipher(randomBytes(32).toString('base64'));
    await runMigrations(postgres.getConnectionUri());
    pool = testPool(postgres.getConnectionUri());
    db = drizzle(pool, { schema });
    service = new BroadcastAudienceService(db as never);
    const [model] = await db
      .insert(aiModel)
      .values({ code: 'GPT_5_MINI', displayName: 'GPT-5 Mini', creditsPerResponse: 1 })
      .returning();
    modelId = model!.id;
  });

  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  it('trial não ativado: só o portal sem registro de assinatura', async () => {
    const semTrial = await newTenant();
    const comTrial = await newTenant();
    await subscribe(comTrial.id, 'trialing');

    expect(await audience({ trialNotActivated: true }, [semTrial.id, comTrial.id])).toEqual([
      semTrial.id,
    ]);
  });

  it('instalação recente fica de fora quando se exige instalado há pelo menos N dias', async () => {
    const antigo = await newTenant({ installedDaysAgo: 2 });
    const recente = await newTenant({ installedDaysAgo: 0 });
    const ids = [antigo.id, recente.id];

    expect(await audience({ trialNotActivated: true, installedAtLeastDays: 1 }, ids)).toEqual([
      antigo.id,
    ]);
    expect(await audience({ trialNotActivated: true }, ids)).toEqual([...ids].sort());
  });

  it('só portais ACTIVE entram por filtro', async () => {
    const ativo = await newTenant();
    const suspenso = await newTenant({ status: 'SUSPENDED' });
    const desinstalado = await newTenant({ status: 'UNINSTALLED' });
    const erro = await newTenant({ status: 'AUTH_ERROR' });

    expect(await audience({}, [ativo.id, suspenso.id, desinstalado.id, erro.id])).toEqual([
      ativo.id,
    ]);
  });

  it('status da assinatura: um ou mais', async () => {
    const a = await newTenant();
    const b = await newTenant();
    const c = await newTenant();
    await subscribe(a.id, 'past_due');
    await subscribe(b.id, 'trial_expired');
    await subscribe(c.id, 'active');
    const ids = [a.id, b.id, c.id];

    expect(await audience({ subscriptionStatus: ['past_due'] }, ids)).toEqual([a.id]);
    expect(await audience({ subscriptionStatus: ['past_due', 'trial_expired'] }, ids)).toEqual(
      [a.id, b.id].sort(),
    );
  });

  it('saldo zerado: soma das carteiras; portal sem registro de saldo conta como zero', async () => {
    const semRegistro = await newTenant();
    const zerado = await newTenant();
    const comSaldo = await newTenant();
    await db.insert(tenantBalance).values({ tenantId: zerado.id });
    await db.insert(tenantBalance).values({ tenantId: comSaldo.id, extraBalance: 10 });

    expect(await audience({ zeroBalance: true }, [semRegistro.id, zerado.id, comSaldo.id])).toEqual(
      [semRegistro.id, zerado.id].sort(),
    );
  });

  it('sem agente ativo: agente inativo não conta', async () => {
    const semAgente = await newTenant();
    const soInativo = await newTenant();
    const comAgente = await newTenant();
    await newAgent(soInativo.id, 'INACTIVE');
    await newAgent(comAgente.id, 'ACTIVE');

    expect(
      await audience({ noActiveAgent: true }, [semAgente.id, soInativo.id, comAgente.id]),
    ).toEqual([semAgente.id, soInativo.id].sort());
  });

  it('sem mensagens há N dias: nunca ou só mensagens antigas', async () => {
    const nunca = await newTenant();
    const antigo = await newTenant();
    const recente = await newTenant();
    await message(antigo.id, (await newAgent(antigo.id)).id, 40);
    await message(recente.id, (await newAgent(recente.id)).id, 2);

    expect(await audience({ noMessagesForDays: 30 }, [nunca.id, antigo.id, recente.id])).toEqual(
      [nunca.id, antigo.id].sort(),
    );
  });

  it('idioma do portal', async () => {
    const pt = await newTenant();
    const en = await newTenant({ locale: 'en' });
    const es = await newTenant({ locale: 'es' });

    expect(await audience({ locales: ['en', 'es'] }, [pt.id, en.id, es.id])).toEqual(
      [en.id, es.id].sort(),
    );
  });

  it('filtros se combinam com E: trial não ativado e em inglês', async () => {
    const alvo = await newTenant({ locale: 'en' });
    const portugues = await newTenant();
    const comTrial = await newTenant({ locale: 'en' });
    await subscribe(comTrial.id, 'trialing');

    expect(
      await audience({ trialNotActivated: true, locales: ['en'] }, [
        alvo.id,
        portugues.id,
        comTrial.id,
      ]),
    ).toEqual([alvo.id]);
  });

  it('a pré-visualização traz o motivo (instalação e assinatura) e o total', async () => {
    const semTrial = await newTenant({ installedDaysAgo: 3 });
    const emTrial = await newTenant();
    await subscribe(emTrial.id, 'trialing');

    const { total, tenants } = await service.preview({});
    expect(total).toBeGreaterThanOrEqual(2);
    expect(tenants.find((t) => t.id === semTrial.id)).toMatchObject({
      domain: semTrial.domain,
      tenantCode: semTrial.tenantCode,
      locale: 'pt-BR',
      subscriptionStatus: null,
      installedAt: semTrial.installedAt.toISOString(),
    });
    expect(tenants.find((t) => t.id === emTrial.id)!.subscriptionStatus).toBe('trialing');
  });

  it('invalidIds separa inexistentes e desinstalados; suspenso é válido', async () => {
    const ok = await newTenant();
    const suspenso = await newTenant({ status: 'SUSPENDED' });
    const desinstalado = await newTenant({ status: 'UNINSTALLED' });
    const inexistente = randomUUID();

    expect(await service.invalidIds([ok.id, suspenso.id, desinstalado.id, inexistente])).toEqual({
      missing: [inexistente],
      uninstalled: [{ id: desinstalado.id, domain: desinstalado.domain }],
    });
  });
});
