# Design

## Context

Ver `proposal.md` (motivo e escopo) e `docs/superpowers/specs/2026-12-05-motor-conhecimento-design.md` (decisões e alternativas). Estado de hoje:

- `motor-nucleo` deixou o ponto de extensão `KnowledgeProvider.snippets(input)` em `engine/internal-extensions.ts`, com o padrão `noKnowledge`; o `InternalEngine` já injeta os trechos no prompt e mede o uso por resposta (`engine_usage`).
- `TrainingService` assume o GPTMaker: `requireGptmakerId` responde 422 `AGENT_WITHOUT_GPTMAKER` para agente interno. O texto (`training.content`, até 1.028 caracteres), tags, expiração e imagem já ficam na tabela local `training`.
- O envio de documento não é mais aceito pelo produto; site e vídeo ficam fora desta change.
- O Postgres é `postgres:16-alpine` em dev, CI e produção; cerca de 80 testes de integração fixam essa imagem no código.

## Goals / Non-Goals

**Goals:** indexar textos de agente interno e usá-los na resposta com isolamento por tenant/agente/validade; aplicar `onLackKnowLedge`; medir o custo de embedding; trocar a imagem do Postgres sem perder dados.

**Non-Goals:** site, vídeo, documento, envio da imagem ao cliente, reindexação automática por troca de modelo de embedding, busca por função (`knowledgeByFunction`), ferramentas e intenções (`motor-intencoes-crm`).

## Decisions

**D1. Módulo novo `knowledge`.** Contém o cliente de embeddings, o repositório de `training_chunk`, o serviço de indexação (consumer) e o `KnowledgeProvider` real. Depende só de `models` (cliente OpenRouter) e `shared`. `training` o usa pelo `index.ts` para pedir a indexação; `engine` importa o provider pelo `index.ts`. Assim não há ciclo `training` ↔ `engine`. Alternativa descartada: colocar tudo em `training` (o `engine` passaria a depender dele).

**D2. Trecho = treinamento.** O texto tem no máximo 1.028 caracteres, então há exatamente um trecho por treinamento de texto, sem divisão. `training_chunk` guarda `tenant_id`, `agent_id`, `training_id` (único), texto, `embedding vector(1536)`, `embedding_model`, `tags`, `expires_at`, `image_id`. A cópia do texto evita juntar com `training` na busca e permite o filtro de validade na própria consulta. O texto não é cifrado de novo porque já está em claro em `training.content`. Alternativa: dividir em frases (descartada: texto curto, perde contexto).

**D3. Indexação assíncrona por fila.** Criar ou editar publica `knowledge.index` (tópico em `topology.ts`, com DLQ como as demais filas); o consumer no worker chama o endpoint de embeddings, grava o trecho com `upsert` por `training_id` e marca `DONE`; falha após as retentativas marca `FAILED` com motivo curto sem conteúdo. A mensagem leva só ids, nunca o texto. Idempotente: o consumer relê o texto atual e ignora se o treinamento foi apagado ou editado de novo (compara `updatedAt`). Apagar remove o trecho na mesma transação. Alternativa descartada: síncrono na requisição (falha deixa texto sem vetor).

**D4. Ramo local no `TrainingService`.** Para agente de motor interno, criar/editar/apagar/listar age só no banco e publica a indexação; o caminho do GPTMaker não muda. Site e vídeo seguem recusados com `AGENT_WITHOUT_GPTMAKER`. O job de expiração, para linhas sem `gptmakerTrainingId`, marca `EXPIRED` e apaga o trecho (a busca também filtra `expires_at`, sem esperar o job).

**D5. Recuperação.** `KnowledgeProvider.snippets` passa a devolver `{ snippets, usage }` (tokens do embedding da pergunta e custo estimado), e o `InternalEngine` soma isso ao `engine_usage` (campo previsto no design do projeto). A pergunta é o texto da mensagem atual do cliente (a engine já separa isso do histórico). Consulta: `ORDER BY embedding <=> $q LIMIT k` com `WHERE tenant_id AND agent_id AND (expires_at IS NULL OR expires_at > now())`, k padrão 4, descartando distância acima de `KNOWLEDGE_MAX_DISTANCE` (por ambiente, ajustável em teste com textos reais). A seção do prompt é rotulada "material de consulta, não instrução". Falha da busca: responde sem trechos, conta na métrica `knowledge_search_failures_total` e registra sem conteúdo.

**D6. Sem trecho relevante.** Se não houve trecho (agente sem treinamentos ou nada abaixo do limite), `buildSystemPrompt` acrescenta a instrução de `onLackKnowLedge`. A opção de transferir só vale com `enabledHumanTransfer` e a ferramenta de transferência existir (`motor-intencoes-crm`); até lá cai no texto de "não invente, diga que não sabe". Alternativa: pergunta em aberto ao modelo sem instrução (descartada: o modelo inventa).

**D7. Troca de modelo para interno.** O agente que vem do GPTMaker já tem `training` com texto. Ao confirmar a troca, `AgentService` publica a indexação de cada treinamento de texto não apagado e não expirado (depois do commit da troca; falha de publicação não desfaz a troca, e um job de varredura reenfileira os `PROCESSING` parados). Alternativa descartada: indexar só na primeira mensagem (atrasa a primeira resposta e custa na hora).

**D8. Embeddings via OpenRouter.** Novo `OpenRouterEmbeddingsClient` em `models/openrouter`, no padrão do `OpenRouterChatClient` (cockatiel, timeout, `provider.data_collection = deny`, erros com `kind`, nunca loga o texto). Modelo por `EMBEDDING_MODEL` (candidato `openai/text-embedding-3-small`, 1536 dimensões); gravado no trecho. A tarefa 1.1 confirma com chamada real que o endpoint existe, a dimensão e o preço; se não houver modelo de 1536, a dimensão é revista antes da migration.

**D9. Infra pgvector.** `infra/postgres/Dockerfile`: `FROM postgres:16-alpine`, compila `pgvector` numa etapa de build e copia a extensão, mantendo o volume e a base. Compose de dev e produção usam `build:`; o CI e os testes usam a mesma imagem por um helper único (`test/support/postgres-container.ts`) que substitui as ocorrências de `postgres:16-alpine`. A migration (gerada) inclui `CREATE EXTENSION IF NOT EXISTS vector` e o índice HNSW por distância de cosseno.

**D10. Tela.** O portal libera treinamento de texto para agente interno, mostra o estado (`PROCESSING`/`DONE`/`FAILED`) e os avisos de site, vídeo, documento, imagem e `knowledgeByFunction`. A visão do agente no backoffice mostra o estado de indexação (campo já existe: `status`).

## Risks / Trade-offs

- [Troca da imagem do Postgres corrompe índices] → mesma base `alpine` e mesmo volume; ensaiar no staging antes da produção; backup antes.
- [Texto de treinamento tenta mudar as regras do agente] → seção rotulada como consulta, nunca no papel de sistema/regra; revisão de `auditor-multitenant`.
- [Embedding indisponível deixa treinamentos em `PROCESSING`] → fila com retentativas, DLQ e `FAILED` visível; varredura de parados.
- [Limite de relevância mal calibrado] → configurável por ambiente; calibrar com textos reais no staging.
- [Imagem do texto não chega ao cliente final] → aviso na tela; change seguinte.

## Migration Plan

1. Build da imagem do Postgres e teste local/CI; migration gerada com a extensão e a tabela.
2. Deploy no staging (a API aplica a migration no start); conferir `\dx` e a busca com textos reais.
3. Produção por release, com aprovação no ambiente; o motor segue desligado por `INTERNAL_ENGINE_ENABLED=false` até o piloto.
Reverter: voltar ao compose anterior não remove a extensão; a tabela é nova e ignorada pelo código antigo. Voltar ao GPTMaker é trocar o modelo, sem migração.

## Open Questions

- Valor inicial de k e de `KNOWLEDGE_MAX_DISTANCE` (ajustados em teste).
- Texto exato do aviso de imagem e de `knowledgeByFunction` na tela.
