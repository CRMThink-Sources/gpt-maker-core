import { describe, expect, it } from 'vitest';
import {
  CRM_TOOL_DEFINITIONS,
  CRM_TOOL_NAMES,
  isCrmToolName,
  parseCrmArguments,
} from './crm-tools';

describe('ferramentas de CRM do motor interno', () => {
  it('oferece as três de CRM, sem as de agenda, com nome aceito pelo provedor de chat', () => {
    const names = CRM_TOOL_DEFINITIONS.map((tool) => tool.function.name);
    expect(names).toEqual([...CRM_TOOL_NAMES]);
    for (const name of names) expect(name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    expect(names).not.toContain('horarios_livres');
    expect(names).not.toContain('agendar_compromisso');
    expect(names).not.toContain('agendamentos_do_cliente');
  });

  it('só os nomes de CRM são reconhecidos', () => {
    expect(isCrmToolName('consultar_cliente')).toBe(true);
    expect(isCrmToolName('horarios_livres')).toBe(false);
    expect(isCrmToolName('registrar_pedido_a1b2c3')).toBe(false);
  });

  describe('parseCrmArguments', () => {
    it('consultar_cliente ignora argumentos: o cliente é o da conversa', () => {
      expect(parseCrmArguments('consultar_cliente', '')).toEqual({ ok: true });
      expect(parseCrmArguments('consultar_cliente', '{"telefone":"123"}')).toEqual({ ok: true });
    });

    it('negocios_do_cliente exige a referência e valida a situação', () => {
      expect(parseCrmArguments('negocios_do_cliente', '{"cliente":" ref-1 "}')).toEqual({
        ok: true,
        cliente: 'ref-1',
      });
      expect(
        parseCrmArguments('negocios_do_cliente', '{"cliente":"ref-1","situacao":"ganhos"}'),
      ).toEqual({ ok: true, cliente: 'ref-1', situacao: 'ganhos' });
      expect(parseCrmArguments('negocios_do_cliente', '{}')).toMatchObject({
        ok: false,
        message: expect.stringContaining('consultar_cliente'),
      });
      expect(
        parseCrmArguments('negocios_do_cliente', '{"cliente":"r","situacao":"todos os dias"}'),
      ).toMatchObject({ ok: false, message: expect.stringContaining('em_andamento') });
    });

    it('etapas_do_funil: o funil é opcional', () => {
      expect(parseCrmArguments('etapas_do_funil', '{}')).toEqual({ ok: true });
      expect(parseCrmArguments('etapas_do_funil', '{"funil":" Vendas B2B "}')).toEqual({
        ok: true,
        funil: 'Vendas B2B',
      });
    });

    it.each(['não é json', '[1]', '"texto"', 'null'])('argumentos inválidos (%s)', (raw) => {
      expect(parseCrmArguments('etapas_do_funil', raw)).toMatchObject({ ok: false });
    });
  });
});
