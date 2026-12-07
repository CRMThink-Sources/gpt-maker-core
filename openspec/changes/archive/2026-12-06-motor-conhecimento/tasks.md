## 1. Base: embeddings, imagem do Postgres e schema

- [x] 1.1 Confirmar com chamada real o endpoint de embeddings do OpenRouter, o modelo de 1536 dimensões e o preço; registrar no `design.md` (D8) e ajustar a dimensão antes da migration se preciso
- [x] 1.2 `OpenRouterEmbeddingsClient` em `models/openrouter` (resiliência, `data_collection = deny`, erros com `kind`, sem logar texto), com testes unitários; variáveis `EMBEDDING_MODEL`, `KNOWLEDGE_TOP_K`, `KNOWLEDGE_MAX_DISTANCE` validadas em `env.ts`
- [x] 1.3 `infra/postgres/Dockerfile` (pgvector sobre `postgres:16-alpine`), compose de dev e produção e CI usando a imagem; helper único de contêiner de teste substituindo as ocorrências de `postgres:16-alpine` nos testes de integração
- [x] 1.4 Schema `training_chunk` (+ índice HNSW por cosseno e índice `(tenant_id, agent_id)`), migration gerada com `CREATE EXTENSION IF NOT EXISTS vector`; `auditor-multitenant` e `guardiao-migracoes` conferem

## 2. Módulo `knowledge`: indexação

- [x] 2.1 Módulo `knowledge` com `index.ts`, repositório do trecho (`upsert` por `training_id`, remoção, busca por similaridade com filtro de tenant/agente/validade) e testes de integração do isolamento e da validade
- [x] 2.2 Fila `knowledge.index` e DLQ em `topology.ts`; consumer no worker (relê o texto, ignora treinamento apagado ou já substituído, marca `DONE`/`FAILED` sem conteúdo no erro); testes
- [x] 2.3 Varredura que reenfileira treinamentos de agente interno parados em `PROCESSING`; métrica de falhas

## 3. Treinamento de agente interno

- [x] 3.1 Ramo local no `TrainingService` para agente de motor interno (criar, editar, apagar, listar sem GPTMaker; publicar indexação; site e vídeo recusados com erro claro); testes de integração
- [x] 3.2 Job `training-expiry` para linhas sem `gptmakerTrainingId`: marca `EXPIRED` e apaga o trecho; testes
- [x] 3.3 Troca de modelo para interno publica a indexação dos textos existentes depois do commit; falha de publicação não desfaz a troca; teste de integração

## 4. Motor: busca e `onLackKnowLedge`

- [x] 4.1 `KnowledgeProvider.snippets` devolve trechos e uso do embedding; implementação real no módulo `knowledge` ligada ao `engine` pelo `index.ts`; falha da busca responde sem trechos
- [x] 4.2 `buildSystemPrompt`: seção de material de consulta (não instrução) e instrução de `onLackKnowLedge` quando não há trecho; testes unitários, incluindo texto de treinamento com instrução
- [x] 4.3 Soma do custo de embedding no `engine_usage` e no `UsageResponseEvent`, sem alterar o débito; teste de integração ponta a ponta (treinamento → resposta com trecho; agente sem treinamento; isolamento entre agentes e tenants)

## 5. Tela e backoffice

- [x] 5.1 Frontend do portal: treinamento de texto liberado em agente interno, estado de indexação, avisos de site/vídeo/documento/imagem e `knowledgeByFunction`; testes de comportamento
- [x] 5.2 Visão do agente no backoffice mostra o estado de indexação por treinamento; teste
- [x] 5.3 Confirmar no código o que a troca de volta ao GPTMaker faz com treinamentos sem `gptmakerTrainingId`; se não republicar sem perda, registrar a decisão e abrir o ponto com o dono do produto

## 6. Fechamento

- [x] 6.1 Runbook (`docs/runbook.md`): imagem do Postgres, ensaio no staging, backup, reenfileirar indexação; `CLAUDE.md` (módulo `knowledge`). Pendente fora do código: ensaio da troca de imagem do Postgres e chamada real de embeddings no staging
- [x] 6.2 Revisões: `revisor-codigo`, `auditor-multitenant`, `guardiao-migracoes`, `revisor-frontend`, `especialista-openspec`
- [x] 6.3 CI local completo (build contracts, format, lint, typecheck, depcruise, `npm test`, integração, build)
