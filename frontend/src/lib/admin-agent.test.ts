import type { BusinessHours } from '@gptmaker/contracts';
import { describe, expect, it } from 'vitest';
import { brl, businessHoursLines, defaultUsagePeriod, usd } from './admin-agent';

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
