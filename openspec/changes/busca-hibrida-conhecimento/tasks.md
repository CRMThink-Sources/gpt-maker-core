## 1. Banco

- [x] 1.1 Criar a branch `feat/busca-hibrida-conhecimento` a partir de `develop` atualizada
- [x] 1.2 Em `shared/database/schema/knowledge.ts`, declarar `content_tsv` (gerada) e o índice GIN; rodar `npm run db:generate -w backend`
- [x] 1.3 Ajustar só a migration nova: `unaccent`, função `f_unaccent` imutável e a expressão da coluna; conferir que `git status backend/drizzle` mostra só a migration esperada
- [x] 1.4 Conferir a migration com o `guardiao-migracoes`

## 2. Configuração

- [x] 2.1 Em `config/env.ts`, adicionar `KNOWLEDGE_HYBRID_ENABLED` (padrão `true`) e `KNOWLEDGE_LEXICAL_MIN_RANK` (padrão `0.05`); atualizar `backend/.env.example`

## 3. Busca

- [x] 3.1 `KnowledgeRepository.searchLexical`: consulta com OU entre lexemas, `ts_rank_cd`, filtros de tenant, agente e validade, rank mínimo e limite
- [x] 3.2 Função pura de fusão RRF (arquivo próprio em `knowledge/`), com teste unitário: ordem, trecho em ambas as listas, desempate estável
- [x] 3.3 `KnowledgeService.search`: rodar vetorial e lexical em paralelo, fundir, aplicar o corte de distância só ao vetorial puro (D4), tratar falha isolada de cada busca (D5) e respeitar `KNOWLEDGE_HYBRID_ENABLED`
- [x] 3.4 `knowledge.types.ts`: `origin` em `sources` (`distance` segue numérico); recalcular `lookup.empty`
- [x] 3.5 Métrica `knowledge_search_duration_seconds` por tipo de busca

## 4. Rastro e contratos

- [x] 4.1 `engine/response-trace.ts` e `packages/contracts`: campo `origin` opcional em cada fonte; `npm run build -w @gptmaker/contracts`
- [x] 4.2 Mostrar a origem do trecho na visão de rastro do portal e do backoffice, com teste de componente
- [x] 4.3 Ajustar `response-analysis/analysis-prompt.ts` para o modelo entender que trecho achado por palavras pode estar acima do limite de distância e mesmo assim ter sido entregue

## 5. Testes

- [x] 5.1 Unitários do `KnowledgeService`: só lexical acima do limite entra; só vetorial acima do limite não entra; falha de uma das buscas não derruba a outra; flag desligada equivale ao comportamento antigo
- [x] 5.2 Integração (`test/integration/`): termo exato com pergunta distante em sentido; isolamento entre agentes e tenants; treinamento expirado e apagado não aparecem; acentos e plural batem

## 6. Verificação

- [x] 6.1 `npm run build -w @gptmaker/contracts`, `npm run format:check && npm run lint && npm run typecheck && npm run depcruise`
- [x] 6.2 `npm test` e `npm run test:integration -w backend`
- [x] 6.3 Rodar `revisor-codigo`, `guardiao-migracoes` e `auditor-multitenant`
- [ ] 6.4 No staging, comparar a taxa de `ABOVE_LIMIT` antes e depois e calibrar `KNOWLEDGE_LEXICAL_MIN_RANK`
- [x] 6.5 Atualizar a nota de `knowledge` no `CLAUDE.md` e arquivar a change com `/opsx:archive`
