# Tasks

## 1. Contratos

- [x] 1.1 Criar `packages/contracts/src/agent-gaps.ts` com `GAP_STATES` (`PENDENTE`/`RESOLVIDA`/`IGNORADA`), `GAP_REASONS` (`SEM_CONTEUDO`/`BUSCA_FRACA`), `AgentGapView`, `AgentGapListView` (`items`, `nextCursor`, `pendingCount`, `supported`, `toolsOff`, `searchCapped`), `gapListQuerySchema` e `resolveGapSchema` (`trainingId`); exportar no `index.ts`
- [x] 1.2 Em `packages/contracts/src/admin-agent.ts`, acrescentar `'internal'` a `TOOL_CALL_KINDS`
- [x] 1.3 Teste dos schemas (limites, estados, `trainingId` obrigatório) e `npm run build -w @gptmaker/contracts` sem erro; conferir com `npm run typecheck` os consumidores de `AdminToolCallKind`

## 2. Banco

- [x] 2.1 Em `backend/src/shared/database/schema/`, criar a tabela `unanswered_question` (D1): `question_cipher` com `encryptedText`, `question_key`, `reason`, `state`, `training_id` sem FK, índice de lista e índice único `(tenant_id, agent_id, dialog_id, question_key)`
- [x] 2.2 `npm run db:generate -w backend` e conferir que `git status backend/drizzle` só tem a migration nova; conferir no schema e na migration se há `CHECK` de `kind` em `engine_tool_call` e no rastro e, se houver, tratá-lo na mesma migration
- [x] 2.3 Revisão do `guardiao-migracoes` na migration e no schema

## 3. Motor: ferramenta e gravação

- [x] 3.1 Em `engine/`, definir `GAP_TOOL_NAME = 'registrar_lacuna'`, a porta `ENGINE_GAP_RECORDER` (`record({ tenantId, agentId, dialogId, messageId, questions, reason })`) e o campo opcional `gap` em `ToolRunResult`; exportar pelo `index.ts`
- [x] 3.2 `ToolKind` (`engine-tools/tool-metrics.ts`) ganha `'internal'`; `EngineToolboxService.offers` acrescenta `registrar_lacuna` por último quando `ENGINE_GAP_TOOL_ENABLED` está ligada e o modelo não satisfaz `lacksTools`; `run` valida a pergunta (3 a 500 caracteres depois de aparar), devolve confirmação curta e preenche `gap`; reservar o nome em `reservedNames` e na criação de intenção. Verificar com testes em `engine-toolbox.service.test.ts` (oferecida sem intenções, não oferecida sem a chave e com modelo sem ferramentas, argumento inválido sem `gap`, sem débito)
- [x] 3.3 `InternalEngine`: acumular `gap` das chamadas em `completion.gaps`; calcular `hasTools`, `loadToolResults` e `lookupClientFirst` só sobre as ferramentas diferentes de `GAP_TOOL_NAME`; depois de `history.append`, com `source === 'channel'`, chamar `ENGINE_GAP_RECORDER` sem esperar, com o motivo calculado de `found.lookup`/`found.sources` (D3). Verificar com testes em `internal.engine.test.ts`: grava só em `channel`, motivo `SEM_CONTEUDO`/`BUSCA_FRACA`, falha do recorder não afeta a resposta nem repete, resposta que falha não grava lacuna
- [x] 3.4 `internal-prompt.ts`: parágrafo da lacuna em `knowledgeSection` só quando a ferramenta é oferecida; sem a ferramenta o prompt fica idêntico ao atual. Verificar com teste de prompt (com e sem a ferramenta, sem menção ao registro para o cliente, sem guia de ferramentas quando é a única)
- [x] 3.5 `ENGINE_GAP_TOOL_ENABLED` em `backend/src/config/env.ts` (padrão `false`), em `backend/.env.example` e em `infra/` (exemplos, sem tocar em `.env.staging`/`.env.prod`); verificar com o teste de env existente

## 4. Módulo `knowledge-gaps`

- [x] 4.1 `knowledge-gaps.repository.ts`: `upsert` (INSERT … ON CONFLICT que só atualiza `last_seen_at`), `list` por cursor com `state`, `pendingCount`, `listForSearch` (até 500), `setState` condicional, `resolve`, `purgeOlderThan`; tudo com `tenantId`. Verificar com teste de integração (Testcontainers): deduplicação por diálogo, mesma pergunta em outro diálogo, estado preservado no conflito
- [x] 4.2 `question-key.ts`: normalização (minúsculas, sem acentos nem pontuação, espaços colapsados) e HMAC-SHA256 com chave derivada de `DATA_ENCRYPTION_KEY`; teste unitário das equivalências do spec (maiúsculas, acento, pontuação)
- [x] 4.3 `knowledge-gaps.service.ts` e o provider de `ENGINE_GAP_RECORDER`: decifra para listar e buscar (normalizando a busca), cifra ao gravar, nunca loga o texto, métrica `unanswered_question_write_failures_total`. Verificar com testes unitários (busca ignora acento e caixa, teto de 500 com `searchCapped`, falha vira log sem texto)
- [x] 4.4 `knowledge-gaps.controller.ts`: `GET`, `POST :id/ignorar`, `POST :id/reabrir`, `POST :id/resolver` com `AppAuth('manage')`; 404 para agente de outro tenant, agente de motor GPTMaker, lacuna de outro agente e treinamento alheio ou que não seja de texto; `resolver` idempotente com o mesmo `trainingId`; `ignorar` recusa lacuna `RESOLVIDA`. A conferência do treinamento usa o `index.ts` de `training`. Verificar com testes de integração do controller (um por cenário de recusa do spec) e `npm run depcruise` sem ciclo
- [x] 4.5 `recording` na listagem a partir da chave, do modelo do agente (`lacksTools`) e do motor (GPTMaker responde 404); teste unitário
- [x] 4.6 Registrar o módulo no `ApiModule` e no `WorkerModule` (o recorder roda no worker, que processa a conversa); `index.ts` como API pública

## 5. Retenção

- [x] 5.1 `KnowledgeGapsRetentionJob` (job próprio, o `engine` não importa o módulo) apaga `unanswered_question` mais antiga que `ENGINE_HISTORY_RETENTION_DAYS`, em lotes e em qualquer estado. Verificar com teste de integração que as três situações (`PENDENTE`, `RESOLVIDA`, `IGNORADA`) são apagadas depois do corte e que lacunas mais novas ficam

## 6. Frontend

- [x] 6.1 `frontend/src/lib/agent-gaps.ts`: cliente da API (`list`, `ignore`, `reopen`, `resolve`) e helpers de texto/estado; teste unitário da lógica pura
- [x] 6.2 `layout.tsx` do agente: aba Lacunas depois de Conversas, só com `agent.engine === 'internal'`, com contador de `pendingCount`; teste de que a aba aparece no motor interno e não no GPTMaker
- [x] 6.3 `app/app/agents/[id]/lacunas/page.tsx`: cartão em lista no estilo de Conversas e Treinamentos, busca, filtro de estado (abre em Pendentes), selo do motivo, "Ver conversa" só quando o diálogo existe, "Ignorar"/"Reabrir", estado vazio, aviso de `recording` diferente de `ACTIVE`, aviso `searchCapped`, "Carregar mais". Testes de componente: lista, busca, filtro, ignorar e reabrir, estado vazio, aviso de modelo sem ferramentas
- [x] 6.4 `AddTrainingModal`: prop `context` (pergunta em destaque, tipo Texto fixo) e `onCreated(training)` devolvendo o treinamento; a página chama `resolver` em seguida; erro só na resolução mostra o aviso com "Tentar de novo" que não cria outro treinamento. Testes: criação e resolução, falha ao criar mantém `PENDENTE`, falha ao resolver oferece nova tentativa
- [x] 6.5 Textos nos três idiomas do app e teste de i18n existente sem chave faltando
- [x] 6.6 `revisor-frontend` na aba e no modal

## 7. Documentação e fechamento

- [x] 7.1 Atualizar `CLAUDE.md` (módulo `knowledge-gaps`, ferramenta `registrar_lacuna`, chave `ENGINE_GAP_TOOL_ENABLED`) e `docs/` onde descreve o motor interno, sem repetir o que o código já diz
- [x] 7.2 Rodar o CI local: `npm run build -w @gptmaker/contracts`, `format:check`, `lint`, `typecheck`, `depcruise`, `npm test`, `npm run test:integration -w backend`, `npm run build`; conferir que `git status backend/drizzle` só tem a migration esperada
- [x] 7.3 Auditorias: `guardiao-migracoes`, `auditor-multitenant` (controller, repository e recorder) e `revisor-codigo`; corrigir o que apontarem
- [x] 7.4 Roteiro no staging com `ENGINE_GAP_TOOL_ENABLED=true`: conversar com um agente interno sem a informação, confirmar a lacuna na aba e o treinamento resolvendo-a, anotar a taxa de chamadas e falsos positivos antes de ligar na produção
