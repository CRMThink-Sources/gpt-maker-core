# Proposal

## Why

A busca de conhecimento do motor interno é só vetorial (cosseno em pgvector). Embeddings perdem termos exatos — nome de produto, sigla, código, valor, "plano 11" —, e nesses casos o trecho certo cai acima de `KNOWLEDGE_MAX_DISTANCE` (`ABOVE_LIMIT`) e o agente responde como se não soubesse. A análise por IA de respostas já classifica esse defeito como `KNOWLEDGE_NOT_RETRIEVED`. Adicionar busca por palavras e fundir com a vetorial corrige esse caso sem custo de LLM nem serviço novo.

## What Changes

- `training_chunk` ganha uma coluna `tsvector` gerada a partir de `content` (configuração `portuguese`, com `unaccent`) e um índice GIN.
- `KnowledgeRepository` ganha a busca lexical (`websearch_to_tsquery` + `ts_rank_cd`), com os mesmos filtros de tenant, agente e validade da busca vetorial.
- `KnowledgeService.search` roda as duas buscas em paralelo e funde as listas por Reciprocal Rank Fusion (RRF), devolvendo os `KNOWLEDGE_TOP_K` melhores.
- Um trecho achado só pela busca lexical entra mesmo acima de `KNOWLEDGE_MAX_DISTANCE`; o corte de distância passa a valer só para o que veio apenas da busca vetorial.
- O rastro da resposta (`lookup`) passa a indicar a origem de cada trecho (`VECTOR`, `LEXICAL` ou `BOTH`), para o backoffice e a análise por IA distinguirem o que foi achado por quê.
- Nova variável `KNOWLEDGE_HYBRID_ENABLED` (padrão `true`): com `false` volta ao comportamento só vetorial, para rollback sem deploy de código.
- Sem mudança no débito de créditos, no custo de embedding nem no formato do prompt.

## Capabilities

### New Capabilities

Nenhuma.

### Modified Capabilities

- `agent-knowledge-base`: o requisito "Uso do conhecimento na resposta" passa a exigir que a busca combine proximidade semântica e correspondência de palavras, e o rastro indique a origem do trecho.

## Impact

- Código: `backend/src/modules/knowledge/` (repository, service, tipos), `backend/src/config/env.ts`, rastro em `backend/src/modules/engine/response-trace.ts` e `packages/contracts` (campo de origem em `sources`).
- Banco: nova migration (extensão `unaccent`, coluna gerada, índice GIN). Reescreve a tabela ao adicionar coluna gerada; avaliar o tamanho de `training_chunk` em produção.
- Sem dependência nova, sem chamada extra a provedor externo e sem alteração em `credit_ledger`.
- Fora do escopo: dividir treinamentos em vários trechos (hierarchical), multi-query e corrective RAG, que ficam para changes próprias.
