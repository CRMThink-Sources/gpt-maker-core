## Context

`KnowledgeService.search` embute a pergunta e consulta `training_chunk` por distância de cosseno (HNSW, `iterative_scan`), com `KNOWLEDGE_TOP_K=4` e corte `KNOWLEDGE_MAX_DISTANCE=0.6`. Hoje há um trecho por treinamento (`training_chunk_training_uq`). Motivação em `proposal.md`.

## Goals / Non-Goals

**Goals:**
- Achar trechos por termo exato sem custo de LLM, sem serviço novo e sem aumentar a latência de forma perceptível.
- Manter isolamento por tenant/agente e validade idênticos à busca vetorial.
- Poder desligar por variável de ambiente.

**Non-Goals:**
- Dividir treinamentos em vários trechos, multi-query, corrective RAG e reranker por modelo.
- Mudar o prompt, o débito de créditos ou o custo de embedding.

## Decisions

**D1 — `tsvector` gerada em `training_chunk`.** Coluna `content_tsv tsvector GENERATED ALWAYS AS (to_tsvector('portuguese', unaccent(content))) STORED` e índice GIN. Alternativa: calcular `to_tsvector` na consulta, sem coluna; descartada por não usar índice. Como o texto do treinamento já é gravado por `save`, a coluna se mantém sozinha, sem mexer no indexador. `unaccent` não é `IMMUTABLE`; a migration cria um wrapper `IMMUTABLE` (`f_unaccent`) para poder usá-lo na coluna gerada.

**D2 — Consulta com `websearch_to_tsquery('portuguese', unaccent(texto))`.** Aceita texto livre sem erro de sintaxe e combina os termos com E. Como pergunta de cliente é longa e E exige todos os termos, a consulta lexical usa OU entre os termos (`to_tsquery` montado com `|` a partir dos lexemas de `websearch_to_tsquery`), ordenada por `ts_rank_cd`. Os termos muito comuns saem pelas stop words do dicionário `portuguese`.

**D3 — Fusão por RRF, `score = Σ 1/(60 + posição)`.** Fusão por posição, sem normalizar escalas (distância e rank lexical não são comparáveis). Alternativa: soma ponderada de pontuações normalizadas; descartada por exigir calibração. Cada busca pega `max(KNOWLEDGE_TOP_K * 3, 10)` candidatos, a fusão fica com os `KNOWLEDGE_TOP_K` melhores.

**D4 — Corte de distância só para o vetorial puro.** Um trecho presente na lista lexical entra mesmo com distância acima do limite; um trecho só vetorial continua precisando estar abaixo. Para a busca lexical não virar ruído, exige-se ao menos `KNOWLEDGE_LEXICAL_MIN_RANK` (padrão `0.05`) em `ts_rank_cd`. Um treinamento com um termo comum num texto enorme tem rank baixo e fica de fora.

**D5 — Execução em paralelo, depois do embedding.** Com o vetor da pergunta pronto, vetorial e lexical rodam com `Promise.allSettled`, cada uma na sua conexão. A lexical também calcula a distância de cosseno dos trechos que acha, para o rastro e o prompt continuarem com `distance` numérico. Falha na lexical vira lista vazia, sem derrubar a resposta; falha na vetorial com a lexical funcionando segue só com a lexical; falha nas duas mantém `FAILED`. Falha do embedding continua zerando os trechos, como hoje (resiliência além disso fica fora do escopo).

**D6 — Origem no rastro.** `KnowledgeSource` ganha `origin: 'VECTOR' | 'LEXICAL' | 'BOTH'`; `distance` continua numérico. `lookup.empty` mantém os motivos atuais; `ABOVE_LIMIT` só vale quando a lexical também não achou nada. `response-trace.ts` e o contrato do rastro aceitam o campo novo como opcional, para linhas já gravadas continuarem válidas.

**D7 — Chave de rollback.** `KNOWLEDGE_HYBRID_ENABLED` (padrão `true`). Com `false`, o serviço não executa a lexical e o resultado é idêntico ao atual.

## Risks / Trade-offs

- **Migration reescreve `training_chunk`** (coluna gerada `STORED`) → a tabela é pequena (um registro por treinamento); conferir o tamanho em produção antes e rodar fora de pico. Em caso de lock longo, criar a coluna nula e preencher em lote fica como plano B.
- **Ruído lexical em texto com termos genéricos** → mitigado pelo rank mínimo (D4); ajustável por env sem deploy de código.
- **Dicionário `portuguese` com clientes que escrevem em outro idioma** → o `simple` seria neutro, mas perde radicalização; fica `portuguese` por ser o idioma dominante, e o vetorial cobre o restante.
- **Aumento de carga no Postgres** (duas consultas por mensagem) → a lexical usa GIN e é barata; observar `knowledge_search_duration` (métrica nova por tipo de busca).

## Migration Plan

1. Migration: `CREATE EXTENSION IF NOT EXISTS unaccent`, função `f_unaccent`, coluna gerada, índice GIN (via `db:generate` + SQL ajustado à mão apenas na migration nova).
2. Deploy no staging (`develop`) com `KNOWLEDGE_HYBRID_ENABLED=true`; comparar `ABOVE_LIMIT` antes e depois no rastro.
3. Produção por release. Rollback: `KNOWLEDGE_HYBRID_ENABLED=false`; a coluna e o índice podem ficar.

## Open Questions

- Medir no staging a taxa atual de `ABOVE_LIMIT` por agente para ter a linha de base antes de ligar.
- O valor inicial de `KNOWLEDGE_LEXICAL_MIN_RANK` precisa ser calibrado com perguntas reais.
