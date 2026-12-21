import { describe, expect, it } from 'vitest';
import {
  GAPS_DEFAULT_LIMIT,
  GAPS_MAX_LIMIT,
  gapListQuerySchema,
  resolveGapSchema,
} from './agent-gaps';

describe('consulta de lacunas do agente (contrato)', () => {
  it('abre em pendentes com o limite padrão', () => {
    expect(gapListQuerySchema.parse({})).toEqual({ state: 'PENDENTE', limit: GAPS_DEFAULT_LIMIT });
  });

  it.each(['PENDENTE', 'RESOLVIDA', 'IGNORADA', 'TODAS'])('aceita o estado %s', (state) => {
    expect(gapListQuerySchema.parse({ state }).state).toBe(state);
  });

  it('recusa estado desconhecido', () => {
    expect(gapListQuerySchema.safeParse({ state: 'ABERTA' }).success).toBe(false);
  });

  it('apara a busca e converte o limite que chega como texto', () => {
    expect(gapListQuerySchema.parse({ q: '  manaus ', limit: '10' })).toMatchObject({
      q: 'manaus',
      limit: 10,
    });
  });

  it('recusa busca vazia ou grande demais', () => {
    expect(gapListQuerySchema.safeParse({ q: '   ' }).success).toBe(false);
    expect(gapListQuerySchema.safeParse({ q: 'x'.repeat(201) }).success).toBe(false);
  });

  it.each([0, -1, GAPS_MAX_LIMIT + 1, 1.5])('recusa o limite %s', (limit) => {
    expect(gapListQuerySchema.safeParse({ limit }).success).toBe(false);
  });
});

describe('resolução da lacuna (contrato)', () => {
  it('exige o id do treinamento', () => {
    expect(resolveGapSchema.safeParse({}).success).toBe(false);
    expect(resolveGapSchema.safeParse({ trainingId: '' }).success).toBe(false);
    const id = '0b2f6f0e-8f5b-4c9e-9d3a-1c2d3e4f5a6b';
    expect(resolveGapSchema.parse({ trainingId: id })).toEqual({ trainingId: id });
    expect(resolveGapSchema.safeParse({ trainingId: 'tr1' }).success).toBe(false);
  });
});
