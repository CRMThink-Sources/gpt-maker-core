# Base de conhecimento do motor próprio — design

Change 2 de 3 do projeto 2 (motor de execução; ver `2026-12-04-motor-execucao-design.md`, D6). Change do OpenSpec: `motor-conhecimento`. Design curto: detalha D6 com o que o código mostrou depois e com o corte combinado na conversa.

## Intenção

O agente de motor interno responde hoje sem base de conhecimento: `onLackKnowLedge` fica guardado e sem efeito, e os treinamentos de um agente interno nem podem ser criados (`requireGptmakerId` responde 422 `AGENT_WITHOUT_GPTMAKER`). O motivo do projeto é custo e controle; sem base de conhecimento o agente interno não substitui o GPTMaker em nenhum agente que dependa de treinamento.

## Objetivos

- Agente de motor interno aceita treinamentos de texto (com imagem associada, tags e expiração) sem tocar no GPTMaker.
- Cada texto vira vetor no próprio Postgres (pgvector); a resposta busca os trechos mais próximos da pergunta e os coloca no prompt.
- `onLackKnowLedge` passa a ter efeito quando não há trecho relevante.
- O custo de embedding entra na medição (`engine_usage`).

## Não objetivos

- `WEBSITE` (coleta, sub-páginas, atualização por `trainingInterval`): change própria, depois desta. Traz proteção contra SSRF e agendamento, o maior risco isolado. Decisão da conversa.
- `DOCUMENT`: o produto não aceita mais enviar documento (spec `agent-training`; o controller só aceita texto, site e vídeo). Não há extração de PDF/DOCX neste corte, nem biblioteca nova para isso. Decisão corrigida depois da leitura do código; a proposta inicial previa documento.
- `VIDEO`: fora do projeto neste corte (decisão do dono do produto).
- Enviar a imagem do treinamento ao cliente final (ver Pontos a conferir).
- Reindexação automática ao trocar o modelo de embedding.

## Anti-objetivo

Vazar conhecimento de um cliente para outro, ou entregar ao modelo um trecho expirado ou de outro agente. A busca filtra sempre por tenant, agente e validade, no próprio SQL.

## Abordagens consideradas

1. **Fila assíncrona + pgvector (escolhida):** a API grava o treinamento, publica na fila, o worker gera o vetor e grava o trecho; `status` vai a `DONE` ou `FAILED`. É o padrão do projeto e não prende a requisição à chamada de embeddings.
2. **Embedding síncrono na requisição:** mais simples, mas uma falha do provedor deixa o texto salvo sem vetor e a tela esperando. Descartada.
3. **Banco vetorial externo:** mais um serviço para operar e uma segunda cópia dos dados do cliente. Descartada no design do projeto.

## Desenho

**Trecho.** Um texto tem no máximo 1.028 caracteres (regra existente), então cada treinamento `TEXT` vira **um trecho**: não há divisão. Tabela `training_chunk`: `tenant_id`, `agent_id`, `training_id`, `content` (texto), `embedding vector(1536)`, `embedding_model`, `tags`, `expires_at`, `image_id`, `created_at`. Índice HNSW no vetor e índice por `(tenant_id, agent_id)`. O texto do trecho é conteúdo de cliente, mas já fica em `training.content` em claro; não se cifra de novo (minha escolha, a conferir com `auditor-multitenant`).

**Ingestão.** Criar, editar e apagar um treinamento de agente interno age só no banco local. Criar/editar publica `training.embed` (fila RabbitMQ, tópico em `topology.ts`, DLQ como as demais); o consumer no worker pede o vetor ao endpoint de embeddings do OpenRouter (mesmo cliente resiliente e a mesma `OPENROUTER_API_KEY`), grava/substitui o trecho e marca `DONE`. Falha após as retentativas marca `FAILED` com `error` sem conteúdo. Apagar remove o trecho. Editar o texto troca o vetor; a mensagem do agente continua usando o trecho antigo até o novo estar pronto. O mesmo caminho serve ao teste do agente.

**Expiração.** O job `training-expiry` já retira treinamentos vencidos do GPTMaker; para agente interno ele marca `EXPIRED` e apaga o trecho. A busca também filtra `expires_at` para não depender do intervalo do job.

**Recuperação.** A cada mensagem, o motor gera o vetor da pergunta (últimas mensagens do usuário, como a pergunta) e busca top-k (padrão 4) por distância de cosseno em `training_chunk`, filtrado por tenant, agente e não expirado, abaixo de um limite de relevância configurável por ambiente. Os trechos entram no prompt de sistema numa seção própria, marcada como material de apoio e não como instrução (reduz injeção por texto de treinamento). Os tokens do embedding da pergunta vão para `engine_usage` (campo previsto no D7). Falha na busca não derruba a resposta: o motor responde sem trechos e registra na métrica.

**`onLackKnowLedge`.** Sem nenhum trecho acima do limite, o prompt recebe a instrução correspondente à setting (responder só com o que sabe, ou transferir quando `enabledHumanTransfer` estiver ligado e a ferramenta existir, que chega na change `motor-intencoes-crm`; até lá vale o texto de recusa gentil). A lista de settings por tela (D10) é atualizada.

**Infra.** `pgvector` exige imagem própria: `FROM postgres:16-alpine` com a extensão compilada, mantendo a base e o volume (a imagem oficial do pgvector é Debian e trocaria a ordenação de textos). Dockerfile em `infra/postgres/`, usado por dev (compose), produção (compose prod) e CI. Cerca de 80 testes de integração fixam `postgres:16-alpine` no código; o plano os centraliza num helper único. A migration cria a extensão (`CREATE EXTENSION IF NOT EXISTS vector`), e a dimensão 1536 é fixa; trocar exige migration e reindexação. Validar no staging antes da produção.

**Modelo de embedding.** Padrão com 1536 dimensões (candidato: `openai/text-embedding-3-small`), configurável por ambiente, gravado em cada trecho. A existência e o preço do endpoint de embeddings do OpenRouter são confirmados no plano com uma chamada real; se não houver modelo de 1536, a dimensão é revista antes da migration.

**Backoffice e tela.** A visão do agente no backoffice mostra o treinamento do agente interno com o estado de indexação (`PROCESSING`/`DONE`/`FAILED`). A tela do agente deixa de bloquear treinamento de texto em agente interno e continua avisando que site, vídeo e `knowledgeByFunction` não valem nesse motor.

## Restrições

- Módulos só por `index.ts`; migrations só geradas; tudo filtrado por `tenantId`; comentários, erros e commits em português.
- Conteúdo do trecho nunca em log. O texto da pergunta enviado ao OpenRouter segue `provider.data_collection = deny` (D8b).
- O débito de créditos não muda; o custo de embedding é medido, não cobrado.

## Pontos a conferir (dono do produto)

- **Imagem do treinamento:** no GPTMaker a imagem do texto é enviada ao cliente final junto com a resposta. O canal publica hoje uma mensagem de texto por resposta. Minha escolha: neste corte o trecho guarda `image_id`, mas a imagem não é enviada, e a tela avisa. Enviar imagem é uma change seguinte.
- **Voltar ao GPTMaker:** o agente interno não tem espelho (`gptmakerAgentId = null`); os treinamentos locais não existem lá. Como o espelho nasce ao trocar de modelo é assunto do `motor-nucleo`; o plano confere se o caminho de sincronização atual (linhas sem `gptmakerTrainingId`) republica os treinamentos locais sem perda. Se não, vira ponto de decisão.

## Deixado ao implementador

Valor padrão de top-k e do limite de relevância (ajustados em teste com textos reais); nome exato do tópico e da fila; formato do aviso de imagem na tela; se a consulta de busca vira uma função SQL ou fica no repositório.

## Riscos

- Troca da imagem do Postgres: mitigada com o mesmo volume, o mesmo `alpine` e validação no staging.
- Texto de treinamento com instrução maliciosa: mitigado pela seção de apoio no prompt e pela revisão de `auditor-multitenant`.
- Custo de embedding sem teto: mitigado por `engine_usage` e pelos limites do D8; o volume é baixo (um vetor por texto e um por mensagem).
