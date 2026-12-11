import { describe, expect, it } from 'vitest';
import { CONTEXT_CHARS, SHORT_MESSAGE_CHARS, buildKnowledgeQuery } from './knowledge-query';

describe('consulta de conhecimento com contexto', () => {
  it('mensagem curta leva a última pergunta do agente antes do texto do cliente', () => {
    expect(buildKnowledgeQuery('R$ 3.000', 'Qual o valor médio da sua conta de luz?')).toBe(
      'Qual o valor médio da sua conta de luz?\nR$ 3.000',
    );
  });

  it('mensagem longa é consultada como está, sem contexto', () => {
    const long = 'a'.repeat(SHORT_MESSAGE_CHARS + 1);
    expect(buildKnowledgeQuery(long, 'pergunta anterior')).toBe(long);
  });

  it('no limite exato ainda conta como curta', () => {
    const edge = 'a'.repeat(SHORT_MESSAGE_CHARS);
    expect(buildKnowledgeQuery(edge, 'pergunta')).toBe(`pergunta\n${edge}`);
  });

  it.each([null, '', '   '])('sem pergunta anterior (%j) usa só o texto do cliente', (previous) => {
    expect(buildKnowledgeQuery('Londrina', previous)).toBe('Londrina');
  });

  it('limita a pergunta do agente, sem deixar meio emoji no fim', () => {
    const previous = 'a'.repeat(CONTEXT_CHARS - 1) + '😀 resto';

    const query = buildKnowledgeQuery('sim', previous);

    expect(query).toBe(`${'a'.repeat(CONTEXT_CHARS - 1)}\nsim`);
  });

  it('texto do cliente vazio continua vazio (imagem sem legenda não busca)', () => {
    expect(buildKnowledgeQuery('', 'pergunta')).toBe('');
    expect(buildKnowledgeQuery('   ', 'pergunta')).toBe('');
  });
});
