import { describe, expect, it, vi } from 'vitest';
import type { TemplateContext } from '@gptmaker/contracts';
import type { BitrixClient } from '../../bitrix';
import { ActionError } from './action-error';
import {
  TriggerActionExecutor,
  type ActionContext,
  type ExecutableAction,
} from './action-executor';

const FUNIL = 454;
const template = {
  contact: { name: 'João', phone: null },
  fields: { pergunta_1: 'Ribeirão Preto' },
} as unknown as TemplateContext;

type Handler = (params: Record<string, unknown>) => unknown;

/** Bitrix falso: cada método devolve o que o teste definir; chamadas ficam registradas. */
function setup(
  handlers: Record<string, Handler>,
  entityData2 = 'LEAD|0|COMPANY|0|CONTACT|9448|DEAL|39806',
) {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const bitrix = {
    call: vi.fn(async (_installation: number, method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === 'imopenlines.dialog.get') return { result: { entity_data_2: entityData2 } };
      const handler = handlers[method];
      if (!handler) throw new Error(`método inesperado: ${method}`);
      const value = handler(params);
      if (value instanceof Error) throw value;
      return { result: value };
    }),
  };
  const executor = new TriggerActionExecutor(bitrix as unknown as BitrixClient, {} as never);
  const run: { deal?: number } = {};
  const context: ActionContext = {
    installationId: 1,
    agentEventId: 'e1',
    dialogId: 'chat12600',
    template,
    run,
  };
  const upsert = (): ExecutableAction =>
    ({
      id: 'i:0',
      secret: null,
      type: 'UPSERT_DEAL',
      config: {
        categoryId: FUNIL,
        stageId: 'C454:NEW',
        fields: { TITLE: 'Lead qualificado: João', COMMENTS: '{{fields.pergunta_1}}' },
      },
    }) as ExecutableAction;
  const comment = (): ExecutableAction =>
    ({
      id: 'i:1',
      secret: null,
      type: 'TIMELINE_COMMENT',
      config: { text: 'Cidade: {{fields.pergunta_1}}' },
    }) as ExecutableAction;
  const methods = () => calls.map((c) => c.method);
  const callOf = (method: string) => calls.find((c) => c.method === method)!;
  return { executor, context, run, upsert, comment, calls, methods, callOf };
}

describe('UPSERT_DEAL e o funil da ação (spec intention-deal-pipeline)', () => {
  it('negócio vinculado no funil certo: atualiza com os campos e a etapa', async () => {
    const t = setup({
      'crm.deal.get': () => ({ CATEGORY_ID: '454', CONTACT_ID: '9448' }),
      'crm.deal.update': () => true,
    });

    const result = await t.executor.execute(t.upsert(), t.context);

    expect(result).toEqual({ dealId: 39806, created: false });
    expect(t.callOf('crm.deal.update').params).toMatchObject({
      id: 39806,
      fields: { TITLE: 'Lead qualificado: João', STAGE_ID: 'C454:NEW' },
    });
    expect(t.methods()).not.toContain('crm.deal.add');
    expect(t.run.deal).toBe(39806);
  });

  it('negócio vinculado em outro funil: cria um novo e não toca no antigo', async () => {
    const t = setup({
      'crm.deal.get': () => ({ CATEGORY_ID: '0', CONTACT_ID: '9448', COMPANY_ID: '77' }),
      'crm.deal.list': () => [],
      'crm.deal.add': () => 40001,
    });

    const result = await t.executor.execute(t.upsert(), t.context);

    expect(result).toEqual({ dealId: 40001, created: true, previousDealId: 39806 });
    expect(t.callOf('crm.deal.add').params).toMatchObject({
      fields: {
        CATEGORY_ID: FUNIL,
        STAGE_ID: 'C454:NEW',
        CONTACT_ID: 9448,
        COMPANY_ID: 77,
        TITLE: 'Lead qualificado: João',
      },
    });
    expect(t.methods()).not.toContain('crm.deal.update');
    expect(t.run.deal).toBe(40001);
  });

  it('funil geral (0) também é conferido: ação no funil 0 atualiza negócio do funil 0', async () => {
    const t = setup({
      'crm.deal.get': () => ({ CATEGORY_ID: '0' }),
      'crm.deal.update': () => true,
    });
    const action = t.upsert();
    (action.config as { categoryId: number }).categoryId = 0;

    expect(await t.executor.execute(action, t.context)).toMatchObject({ created: false });
  });

  it('sem negócio vinculado: cria como antes, sem ler nenhum negócio', async () => {
    const t = setup({ 'crm.deal.add': () => 40002 }, 'LEAD|0|COMPANY|0|CONTACT|9448|DEAL|0');

    const result = await t.executor.execute(t.upsert(), t.context);

    expect(result).toEqual({ dealId: 40002, created: true });
    expect(t.methods()).not.toContain('crm.deal.get');
    expect(t.callOf('crm.deal.add').params).toMatchObject({ fields: { CONTACT_ID: 9448 } });
  });

  it('falha ao ler o negócio: a ação falha e nada é criado nem atualizado', async () => {
    const t = setup({ 'crm.deal.get': () => ({}) });

    await expect(t.executor.execute(t.upsert(), t.context)).rejects.toBeInstanceOf(ActionError);
    expect(t.methods()).not.toContain('crm.deal.add');
    expect(t.methods()).not.toContain('crm.deal.update');
  });

  it('erro do Bitrix ao ler o negócio também impede qualquer escrita', async () => {
    const t = setup({ 'crm.deal.get': () => new Error('indisponível') });

    await expect(t.executor.execute(t.upsert(), t.context)).rejects.toBeInstanceOf(ActionError);
    expect(t.methods()).not.toContain('crm.deal.add');
  });

  it('segunda qualificação: reaproveita o negócio já criado, sem abrir outro nem mudar a etapa', async () => {
    const t = setup({
      'crm.deal.get': () => ({ CATEGORY_ID: '0', CONTACT_ID: '9448' }),
      'crm.deal.list': () => [{ ID: '40001' }],
      'crm.deal.update': () => true,
    });

    const result = await t.executor.execute(t.upsert(), t.context);

    expect(result).toEqual({ dealId: 40001, created: false, previousDealId: 39806 });
    expect(t.callOf('crm.deal.update').params).toMatchObject({ id: 40001 });
    expect(JSON.stringify(t.callOf('crm.deal.update').params)).not.toContain('STAGE_ID');
    expect(t.callOf('crm.deal.list').params).toMatchObject({
      filter: {
        CATEGORY_ID: FUNIL,
        CONTACT_ID: 9448,
        CLOSED: 'N',
        TITLE: 'Lead qualificado: João',
      },
    });
    expect(t.methods()).not.toContain('crm.deal.add');
  });

  it('busca do reaproveitamento falha: segue e cria o negócio', async () => {
    const t = setup({
      'crm.deal.get': () => ({ CATEGORY_ID: '0', CONTACT_ID: '9448' }),
      'crm.deal.list': () => new Error('fora do ar'),
      'crm.deal.add': () => 40003,
    });

    expect(await t.executor.execute(t.upsert(), t.context)).toMatchObject({
      dealId: 40003,
      created: true,
    });
  });
});

describe('passos seguintes usam o negócio da execução', () => {
  it('comentário vai para o negócio novo, não para o vinculado ao diálogo', async () => {
    const t = setup({
      'crm.deal.get': () => ({ CATEGORY_ID: '0', CONTACT_ID: '9448' }),
      'crm.deal.list': () => [],
      'crm.deal.add': () => 40001,
      'crm.timeline.comment.add': () => 7,
    });

    await t.executor.execute(t.upsert(), t.context);
    const result = await t.executor.execute(t.comment(), t.context);

    expect(t.callOf('crm.timeline.comment.add').params).toMatchObject({
      fields: { ENTITY_ID: 40001, ENTITY_TYPE: 'deal', COMMENT: 'Cidade: Ribeirão Preto' },
    });
    expect(result).toMatchObject({ entityId: 40001 });
  });

  it('sem UPSERT_DEAL antes, o comentário segue o vínculo do diálogo', async () => {
    const t = setup({ 'crm.timeline.comment.add': () => 8 });

    await t.executor.execute(t.comment(), t.context);

    expect(t.callOf('crm.timeline.comment.add').params).toMatchObject({
      fields: { ENTITY_ID: 39806, ENTITY_TYPE: 'deal' },
    });
  });

  it('gatilho (sem estado de execução) continua funcionando: o vínculo vale', async () => {
    const t = setup({
      'crm.deal.get': () => ({ CATEGORY_ID: '454' }),
      'crm.deal.update': () => true,
    });
    const { run: _run, ...withoutRun } = t.context;

    expect(await t.executor.execute(t.upsert(), withoutRun)).toMatchObject({ dealId: 39806 });
  });
});
