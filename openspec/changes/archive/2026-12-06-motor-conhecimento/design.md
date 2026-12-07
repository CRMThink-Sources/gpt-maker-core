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

**D1. Módulo novo `knowledge`.** Contém o repositório de `training_chunk`, o serviço de indexação (consumer e varredura), a busca e o `KnowledgeProvider` real (o símbolo `KNOWLEDGE_PROVIDER` e a interface moraram em `engine/internal-extensions.ts` no `motor-nucleo` e passaram para `knowledge`; o `engine` os importa pelo `index.ts`). Depende de `models` (cliente de embeddings) e `agents` (só `AgentEvents`, para reagir à troca de motor). `training` o usa pelo `index.ts` para pedir a indexação. Assim não há ciclo `training` ↔ `engine`. Alternativa descartada: colocar tudo em `training` (o `engine` passaria a depender dele).

**D2. Trecho = treinamento.** O texto tem no máximo 1.028 caracteres, então há exatamente um trecho por treinamento de texto, sem divisão. `training_chunk` guarda `tenant_id`, `agent_id`, `training_id` (único), texto, `embedding vector(1536)`, `embedding_model`, `tags`, `expires_at`, `image_id`. A cópia do texto evita juntar com `training` na busca e permite o filtro de validade na própria consulta. O texto não é cifrado de novo porque já está em claro em `training.content`. Alternativa: dividir em frases (descartada: texto curto, perde contexto).

**D3. Indexação assíncrona por fila.** Criar ou editar publica `knowledge.index` (tópico em `topology.ts`, com DLQ como as demais filas); o consumer no worker chama o endpoint de embeddings, grava o trecho com `upsert` por `training_id` e marca `DONE`; falha após as retentativas marca `FAILED` com motivo curto sem conteúdo. A mensagem leva só ids, nunca o texto. Idempotente: o consumer relê o texto atual e ignora se o treinamento foi apagado ou editado de novo (compara `updatedAt`). Apagar (soft delete do treinamento) remove o trecho logo em seguida, e a busca já ignora trecho de treinamento apagado. Alternativa descartada: síncrono na requisição (falha deixa texto sem vetor).

**D4. Ramo local no `TrainingService`.** Para agente de motor interno, criar/editar/apagar/listar age só no banco e publica a indexação; o caminho do GPTMaker não muda. Site e vídeo seguem recusados com `AGENT_WITHOUT_GPTMAKER`. O job de expiração, para linhas sem `gptmakerTrainingId`, marca `EXPIRED` e apaga o trecho (a busca também filtra `expires_at`, sem esperar o job).

**D5. Recuperação.** `KnowledgeProvider.snippets` passa a devolver `{ snippets, usage }` (tokens do embedding da pergunta e custo estimado), e o `InternalEngine` soma isso ao `engine_usage` (campo previsto no design do projeto). A pergunta é o texto da mensagem atual do cliente (a engine já separa isso do histórico). Consulta: `ORDER BY embedding <=> $q LIMIT k` com `WHERE tenant_id AND agent_id AND (expires_at IS NULL OR expires_at > now())`, k padrão 4, descartando distância acima de `KNOWLEDGE_MAX_DISTANCE` (por ambiente, ajustável em teste com textos reais). A seção do prompt é rotulada "material de consulta, não instrução". Falha da busca: responde sem trechos, conta na métrica `knowledge_search_failures_total` e registra sem conteúdo.

**D6. Sem trecho relevante.** `onLackKnowLedge` é texto livre escrito pelo cliente (até 2.000 caracteres): o que o agente deve fazer quando não souber. `buildSystemPrompt` sempre acrescenta a instrução "quando a informação não estiver no material nem nas instruções, <texto do cliente>"; sem texto, usa o padrão (dizer com educação que não tem a informação e oferecer um atendente; nunca inventar). Transferir de fato só vale com a ferramenta de transferência (`motor-intencoes-crm`); até lá o texto do cliente é uma instrução ao modelo. Alternativa: pergunta em aberto ao modelo sem instrução (descartada: o modelo inventa).

**D7. Troca de modelo para interno.** O agente que vem do GPTMaker já tem `training` com texto. `AgentService` emite `engine-changed` (`AgentEvents`) depois de gravar a troca; o `KnowledgeAgentListener` reage e enfileira os textos sem trecho atual. Falha ao reagir não desfaz a troca: a varredura do minuto seguinte indexa o mesmo conjunto (texto concluído sem trecho, ou em processamento parado há mais de 3 minutos), então o resultado não depende do evento. Alternativa descartada: indexar só na primeira mensagem (atrasa a primeira resposta e custa na hora).

**D8. Embeddings via OpenRouter.** Novo `OpenRouterEmbeddingsClient` em `models/openrouter`, no padrão do `OpenRouterChatClient` (cockatiel, timeout, `provider.data_collection = deny`, erros com `kind`, nunca loga o texto). Modelo por `EMBEDDING_MODEL` (candidato `openai/text-embedding-3-small`, 1536 dimensões); gravado no trecho. Confirmado (tarefa 1.1) na listagem pública `GET /embeddings/models` do OpenRouter: `openai/text-embedding-3-small` existe, custa US$ 0,02 por milhão de tokens e tem 1536 dimensões nativas; o cliente envia `dimensions` e recusa vetor de outro tamanho. A chamada real com a chave fica para o staging (não há `OPENROUTER_API_KEY` no ambiente local).

**D9. Infra pgvector.** `infra/postgres/Dockerfile`: `FROM postgres:16-alpine`, compila `pgvector` numa etapa de build e copia a extensão, mantendo o volume e a base. Compose de dev e produção usam `build:`; o CI e os testes usam a mesma imagem por helpers únicos (`test/support/postgres-image.ts` e `build-postgres-image.ts`, com `globalSetup`) que substitui as ocorrências de `postgres:16-alpine`. A migration `0032` (gerada) inclui `CREATE EXTENSION IF NOT EXISTS vector` e o índice HNSW por distância de cosseno; a `0033` acrescenta as colunas de medição de embedding em `engine_usage`. Pré-condição de deploy: a imagem com pgvector precisa estar publicada e o Postgres recriado antes da API subir, e o papel do banco precisa poder criar a extensão. Texto do treinamento e vetor ficam em claro, como `training.content` (sem regressão).

**D11. Treinamento local e sincronização.** Agente de modelo interno, com ou sem espelho no GPTMaker, tem treinamento só local: o `training-sync` (hora em hora) o ignora, porque sincronizar marcaria os textos locais como perdidos e importaria o que sobrou no GPTMaker. Falha de indexação transitória mantém o texto em processamento (a varredura repete); só passa a falho depois de 1 dia ou em erro permanente.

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

- Valor de k (4) e de `KNOWLEDGE_MAX_DISTANCE` (0,6) definidos como padrão em `env.ts`; ajustar com dados reais no staging.
- Texto exato do aviso de imagem e de `knowledgeByFunction` na tela.
- **Volta ao GPTMaker (tarefa 5.3, ponto aberto com o dono do produto).** Conferido no código: ao trocar de volta para um modelo do GPTMaker, o espelho recebe perfil e settings, mas os textos criados ou editados enquanto o agente era interno **não são enviados** ao GPTMaker (a sincronização só puxa de lá) e os que foram apagados localmente voltam a ser importados de lá. Ou seja, voltar não perde o que o GPTMaker tinha, mas o agente de volta ao GPTMaker não conhece o que foi ensinado no motor interno. Esta change não resolve isso; propostas: (a) reenviar ao GPTMaker os textos locais ao voltar (cria `createTraining` por texto, com ids e callbacks) ou (b) manter o aviso na troca informando que os treinamentos feitos no motor interno não vão junto. Até a decisão, o aviso de troca do portal deve citar isso.
