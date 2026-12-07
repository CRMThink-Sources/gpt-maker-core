import type { BusinessHours } from '@gptmaker/contracts';
import { describe, expect, it } from 'vitest';
import { TOOL_CALL_OUTCOMES } from '@gptmaker/contracts';
import {
  brl,
  businessHoursLines,
  defaultUsagePeriod,
  TOOL_OUTCOME_LABELS,
  toolCallsPath,
  toolOutcomeTone,
  usd,
} from './admin-agent';

const hours = (days: Partial<BusinessHours['days']>): BusinessHours => ({
  timezone: 'America/Sao_Paulo',
  days: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [], ...days },
});

describe('visão do agente: formatos', () => {
  it('formata reais e dólares com a precisão que o custo por resposta pede', () => {
    expect(brl(1.5).replace(/\s/g, ' ')).toBe('R$ 1,50');
    expect(usd(0.0123)).toBe('$0.0123');
    expect(usd(0.1)).toBe('$0.10');
  });

  it('resume o horário de funcionamento por dia, com fechado nos dias sem intervalo', () => {
    const lines = businessHoursLines(
      hours({
        mon: [
          { start: '09:00', end: '12:00' },
          { start: '13:00', end: '18:00' },
        ],
      }),
    );
    expect(lines[0]).toBe('Seg: 09:00–12:00, 13:00–18:00');
    expect(lines[5]).toBe('Sáb: fechado');
    expect(lines).toHaveLength(7);
  });

  it('o período padrão cobre 30 dias terminando hoje', () => {
    const { from, to } = defaultUsagePeriod(new Date(2026, 11, 4, 10));
    expect(to).toBe('2026-12-04');
    expect(from).toBe('2026-11-05');
  });
});

describe('chamadas de ferramenta: endereço e rótulos', () => {
  const period = { from: '2026-12-01', to: '2026-12-07' };

  it('monta o endereço só com o período quando não há filtro', () => {
    expect(toolCallsPath('t1', 'a1', period)).toBe(
      '/admin/tenants/t1/agents/a1/tool-calls?from=2026-12-01&to=2026-12-07',
    );
  });

  it('inclui só os filtros preenchidos e o cursor, codificado', () => {
    const path = toolCallsPath(
      't1',
      'a1',
      { ...period, kind: 'api', outcome: '', source: 'test' },
      'a+b/c=',
    );
    expect(path).toContain('kind=api');
    expect(path).toContain('source=test');
    expect(path).not.toContain('outcome=');
    expect(path).toContain('cursor=a%2Bb%2Fc%3D');
  });

  it('todo resultado do contrato tem rótulo e cor', () => {
    for (const outcome of TOOL_CALL_OUTCOMES) {
      expect(TOOL_OUTCOME_LABELS[outcome]).toBeTruthy();
      expect(['green', 'amber', 'red', 'zinc']).toContain(toolOutcomeTone(outcome));
    }
    expect(toolOutcomeTone('ok')).toBe('green');
    expect(toolOutcomeTone('failed')).toBe('red');
  });
});
