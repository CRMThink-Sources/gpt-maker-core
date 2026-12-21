import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { normalizeQuestion, QuestionKeys } from './question-key';

const keys = new QuestionKeys(randomBytes(32));

describe('normalizeQuestion', () => {
  it('ignora maiúsculas, acentos, pontuação e espaços extras', () => {
    expect(normalizeQuestion('  Vocês   ENTREGAM em Manaus?! ')).toBe('voces entregam em manaus');
  });

  it('mantém letras e números de outros alfabetos', () => {
    expect(normalizeQuestion('¿Cuánto cuesta el plan 2?')).toBe('cuanto cuesta el plan 2');
  });

  it('só pontuação vira vazio', () => {
    expect(normalizeQuestion('?!... ---')).toBe('');
  });
});

describe('QuestionKeys', () => {
  it('perguntas equivalentes têm a mesma chave no mesmo tenant', () => {
    const a = keys.of('t1', 'Vocês entregam em Manaus?');
    expect(a).toBe(keys.of('t1', 'voces entregam em manaus'));
    expect(a).toBe(keys.of('t1', 'VOCÊS  entregam, em Manaus!!'));
  });

  it('perguntas diferentes têm chaves diferentes', () => {
    expect(keys.of('t1', 'Vocês entregam em Manaus?')).not.toBe(
      keys.of('t1', 'Vocês entregam em Belém?'),
    );
  });

  it('a mesma pergunta tem chave diferente em outro tenant', () => {
    expect(keys.of('t1', 'Vocês entregam em Manaus?')).not.toBe(
      keys.of('t2', 'Vocês entregam em Manaus?'),
    );
  });

  it('com outra chave de dados a chave muda e o texto não aparece nela', () => {
    const other = new QuestionKeys(randomBytes(32));
    const key = keys.of('t1', 'Vocês entregam em Manaus?')!;
    expect(key).not.toBe(other.of('t1', 'Vocês entregam em Manaus?'));
    expect(key.toLowerCase()).not.toContain('manaus');
  });

  it('pergunta sem letra nem número não tem chave', () => {
    expect(keys.of('t1', '???')).toBeNull();
  });
});
