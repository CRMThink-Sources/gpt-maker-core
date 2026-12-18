# Tasks

## 1. Contratos e tabela do rastro

- [x] 1.1 Em `packages/contracts`, criar os schemas zod e tipos de `ChatDialogView` (com `contactName` anulável), `ChatMessageView`, `ResponseTraceView` (trechos com `trainingName`, `removed`, `distance`, `content`, `truncated`; ferramentas com `kind`, `name`, `outcome`, `durationMs`, `args`, `output`, `detail`, `truncated`) e das páginas com cursor; testes em `*.test.ts` ao lado; verificar com `npx vitest run` em `packages/contracts` e `npm run build -w @gptmaker/contracts`
- [x] 1.2 Em `backend/src/shared/database/schema/engine.ts`, criar `engine_response_trace` (design D1: FK única com `ON DELETE CASCADE` para `conversation_message`, `knowledge` e `tools` como `encryptedText`, índice por tenant, agente e diálogo) e a coluna anulável `contact_name` (`encryptedText`) em `dialog_state` (`schema/agents.ts`, design D9), exportar no `index.ts` do schema e gerar a migration com `npm run db:generate -w backend`; verificar que `git status backend/drizzle` mostra só a migration nova e que `guardiao-migracoes` não aponta problema
- [x] 1.3 Teste de integração `test/integration/response-trace-schema.test.ts`: apagar a mensagem do assistente apaga o rastro (inclusive pelo `deleteOlderThan` da retenção) e o conteúdo está cifrado em repouso; verificar com `npx vitest run --project integration test/integration/response-trace-schema.test.ts` em `backend/`

## 2. Busca de conhecimento informa a origem dos trechos

- [x] 2.1 Em `knowledge`, fazer `KnowledgeRepository.search` e `KnowledgeService.search` devolverem `sources` (`trainingId`, `distance`, `content`) na mesma ordem de `snippets`, sem mudar a seleção nem os limites; testes unitários cobrindo ordem igual, falha da busca sem `sources` e custo do embedding intacto; verificar com `npx vitest run --project unit src/modules/knowledge`
- [x] 2.2 Atualizar `KnowledgeResult` e `noKnowledge`, e confirmar que `engine` e `agent-test` continuam compilando; verificar com `npm run typecheck`

## 3. Ferramentas devolvem o rastro da chamada

- [x] 3.1 Em `engine-tools`, estender `ToolRunResult` (em `internal-extensions.ts`) com `trace` opcional e fazer `EngineToolboxService.run` preenchê-lo com origem, nome (nulo se a ferramenta não existe), resultado, duração, argumentos brutos, retorno e, no Bitrix24, o `results` da execução; nunca incluir token, cabeçalho nem URL da API; testes em `engine-toolbox.service.test.ts` para Bitrix24, API do cliente, CRM, falha, tempo esgotado, argumento inválido e ferramenta inexistente (sem o nome que o modelo escreveu); verificar com `npx vitest run --project unit src/modules/engine-tools`
- [x] 3.2 Garantir por teste que `engine_tool_call` continua sem argumentos nem retorno e que `reusable` e o texto devolvido ao modelo não mudaram; verificar com `npx vitest run --project unit src/modules/engine-tools/engine-toolbox.service.test.ts`

## 4. Motor grava o rastro

- [x] 4.1 Criar `ResponseTraceRepository` no `engine` (gravar e ler, sempre com `tenantId`) e a montagem do JSON cifrado com os limites de design D3 (argumentos, retorno, `detail` e trecho) e `truncated`; testes unitários puros do truncamento e da forma gravada; verificar com `npx vitest run --project unit src/modules/engine`
- [x] 4.2 Fazer `ConversationHistoryRepository.append` e `ConversationHistoryService.append` devolverem os ids inseridos, ajustando os testes existentes; verificar com `npx vitest run --project unit src/modules/engine`
- [x] 4.3 Em `InternalEngine`, acumular os rastros em `converse`, gravar o rastro da resposta depois do `append` sem `await` e sem derrubar a resposta, só quando `source === 'channel'` e nunca para aviso de limite; testes: resposta com conhecimento e ferramenta, resposta vazia de rastro, teste do agente sem rastro, falha do repositório de rastro com resposta entregue e erro só em log; verificar com `npx vitest run --project unit src/modules/engine/internal.engine.test.ts` (ou o arquivo de teste do motor existente)
- [x] 4.4 Gravar o nome do contato: fazer o `InternalEngine` (ou um método do `ConversationHistoryRepository`) dar `upsert` de `contact_name` em `dialog_state` a cada resposta do canal com `chatName` preenchido, sem `await` e sem derrubar a resposta, nunca no teste do agente e sem apagar o nome conhecido quando o `chatName` vier vazio; testes unitários: grava, atualiza para o nome mais novo, ignora nome vazio, ignora o teste e falha do banco com resposta entregue; verificar com `npx vitest run --project unit src/modules/engine`
- [x] 4.5 Limpar o nome na retenção: na `conversation-retention`, depois de cada lote, anular `contact_name` dos diálogos sem nenhuma mensagem restante, sem mexer nas demais colunas de `dialog_state`; teste de integração: o diálogo que perdeu a última mensagem fica sem nome e o que ainda tem mensagem mantém; verificar com `npx vitest run --project integration test/integration/conversation-retention.test.ts` (ou o arquivo de integração da retenção existente)
- [x] 4.6 Teste de integração do motor interno: uma conversa real grava um rastro ligado à mensagem do assistente com os trechos e a ferramenta; isolamento entre tenants com a mesma chave de mensagem; verificar com `npx vitest run --project integration test/integration/internal-engine.test.ts`
- [x] 4.7 Atualizar `docs/runbook.md` com a retenção do rastro e do nome do contato (seguem `ENGINE_HISTORY_RETENTION_DAYS`) e o limite de segredo ecoado pela API do cliente; verificar relendo a seção do motor interno

## 5. Módulo `chats` e rotas do portal

- [x] 5.1 Criar `backend/src/modules/chats` com `index.ts` e `ChatsService`: lista de diálogos (agrupada por `dialog_key` com o prefixo do tenant, só `USER`/`ASSISTANT`, com cursor e o `contactName` lido de `dialog_state`), mensagens (sem papel `TOOL`, com `hasTrace`) e rastro (com nome do treinamento resolvido na leitura e `removed` para o apagado); agente de outro tenant, inexistente ou de motor GPTMaker conforme as specs; testes unitários da montagem; verificar com `npx vitest run --project unit src/modules/chats`
- [x] 5.2 Criar o controller do portal com `@AppAuth('manage')` e DTOs de `@gptmaker/contracts` para as três rotas do design D5; verificar com testes de integração `test/integration/chats-http.test.ts`: lista, mensagens, rastro, 404 para agente e diálogo de outro tenant, 401 sem sessão, 403 sem permissão de gestão e teste do agente fora da lista
- [x] 5.3 Rodar `npm run depcruise` e conferir que `chats` só importa outros módulos pelo `index.ts` e que `engine` não importa `chats`; verificar com a saída sem violações
- [x] 5.4 Revisão: rodar `auditor-multitenant` no diff de `chats` e do rastro e corrigir os achados; verificar com o relatório sem pendência de isolamento

## 6. Backoffice: conversas com auditoria

- [x] 6.1 Em `backoffice`, adicionar as três rotas sob `admin/tenants/:id/agents/:agentId/chats` usando `ChatsService`; as três (lista, mensagens e rastro) gravam `agent.chats.view` antes de responder e devolvem 503 se a gravação falhar; testes de integração: auditoria gravada com operador, tenant, agente e, quando houver, diálogo e mensagem, sem copiar nome nem texto; falha de auditoria sem nenhum conteúdo entregue (inclusive na lista); agente de outro tenant 404; verificar com `npx vitest run --project integration test/integration/backoffice-agent-chats-http.test.ts`
- [x] 6.2 Adicionar o rótulo legível de `agent.chats.view` na tela de Auditoria (backend que lista as ações e o frontend que as exibe) com teste do rótulo; verificar com `npx vitest run` na pasta afetada
- [x] 6.3 Atualizar `CLAUDE.md`: a regra "o texto das conversas nunca é exposto" passa a citar a exceção da aba de conversas auditada por `agent.chats.view`, e acrescentar o módulo `chats` e `engine_response_trace` na descrição dos módulos; verificar relendo o trecho do `backoffice` e do `engine`
- [x] 6.4 Revisão: rodar `revisor-codigo` e `guardiao-migracoes` no diff até aqui e corrigir os achados; verificar com os relatórios sem pendência

## 7. Frontend: conversas no portal

- [x] 7.1 Antes de escrever, consultar `node_modules/next/dist/docs/` para as APIs de rota e dados que serão usadas; depois criar os clientes de API em `frontend/src/lib/` (lista, mensagens, rastro) com tipos de `@gptmaker/contracts` e testes sem renderizar; verificar com `npx vitest run` em `frontend/`
- [x] 7.2 Criar o componente compartilhado `ResponseTraceModal` em `frontend/src/components/` (treinamentos com nome, proximidade e trecho; ações com ferramenta, origem, resultado, duração, argumentos e retorno; estados "anterior ao recurso ou já apagado", "não usou treinamento nem ação", "treinamento removido" e "truncado") e a lógica pura de montagem em `lib/`; testes de componente com Testing Library cobrindo cada estado; verificar com `npx vitest run` do arquivo
- [x] 7.3 Criar as telas `/app/agents/[id]/chats` (lista paginada com o nome do contato, ou só o identificador quando não há nome, com o aviso de retenção e o estado de agente do GPTMaker) e `/app/agents/[id]/chats/[dialogId]` (cabeçalho com o nome e mensagens com o botão do rastro em cada resposta do agente), acrescentar o acesso a partir do agente e os textos em português no i18n do portal; testes de comportamento visível; verificar com `npx vitest run` em `frontend/`
- [x] 7.4 Revisão: rodar `revisor-frontend` no diff do portal e corrigir os achados; verificar com o relatório sem pendência

## 8. Frontend: aba de conversas no backoffice

- [x] 8.1 Criar os clientes de API do `/admin` para as três rotas e a aba "Conversas" na ficha do agente, reutilizando `ResponseTraceModal`, com o nome do contato na lista e no cabeçalho, sem nenhum controle de edição e com o aviso de que cada leitura (lista, diálogo e rastro) fica na auditoria; tratar o 503 de auditoria com mensagem clara e o agente do GPTMaker com o aviso da spec; testes de comportamento visível; verificar com `npx vitest run` em `frontend/`
- [x] 8.2 Revisão: rodar `revisor-frontend` no diff do backoffice e corrigir os achados; verificar com o relatório sem pendência

## 9. Verificação final

- [x] 9.1 Replicar o CI: `npm run build -w @gptmaker/contracts`, `npm run format:check && npm run lint && npm run typecheck && npm run depcruise`, `npm test`, `npm run test:integration -w backend` e `npm run build`; verificar com tudo verde (ruídos de `.claude/worktrees/` e `.agents/skills/` já conhecidos no `CLAUDE.md` não contam)
- [x] 9.2 Rodar `guardiao-migracoes`, `auditor-multitenant`, `revisor-codigo` e `especialista-openspec` no diff completo; verificar com os relatórios sem pendência e a change pronta para `/opsx:archive`
- [x] 9.3 Depois do deploy no staging, conferir numa conversa real do agente de motor interno que o rastro aparece na janela do portal e do backoffice, que `agent.chats.view` aparece na Auditoria e que uma resposta anterior ao recurso mostra a explicação; verificar com a conferência manual descrita aqui e o `select` de `engine_response_trace` no staging

> Nota (2026-12-17): tarefas 9.3 marcadas a pedido do responsável para o arquivamento; a execução delas não foi verificada nesse momento.
