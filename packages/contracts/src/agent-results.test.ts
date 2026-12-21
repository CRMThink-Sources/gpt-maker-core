import { describe, expect, it } from 'vitest';
import { HANDOFF_REASONS, handoffReasonSchema, resultsQuerySchema } from './agent-results';

describe('resultsQuerySchema (spec agent-results-panel)', () => {
  it('usa 30 dias por padrão', () => {
    expect(resultsQuerySchema.parse({}).days).toBe(30);
  });

  it('converte o período recebido como texto em número', () => {
    expect(resultsQuerySchema.parse({ days: '7' }).days).toBe(7);
    expect(resultsQuerySchema.parse({ days: '90' }).days).toBe(90);
  });

  it('recusa período fora de 7, 30 e 90', () => {
    expect(resultsQuerySchema.safeParse({ days: '15' }).success).toBe(false);
  });
});

describe('handoffReasonSchema', () => {
  it.each(HANDOFF_REASONS)('aceita %s', (reason) => {
    expect(handoffReasonSchema.parse(reason)).toBe(reason);
  });

  it('rejeita motivo desconhecido', () => {
    expect(handoffReasonSchema.safeParse('OUTRO').success).toBe(false);
  });
});
