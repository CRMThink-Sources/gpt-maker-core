# Tasks

## 1. Contracts

- [x] 1.1 Em `packages/contracts/src/agent-chats.ts`, adicionar `PromptSentView` (`system`, `truncated`, `model`, `maxTokens`, `historyMessages`, `tools: string[]`) e `AdminResponseTraceView` (`ResponseTraceView` mais `prompt: PromptSentView | null`); `ResponseTraceView` não muda (D5)
- [x] 1.2 `npm run build -w @gptmaker/contracts` e conferir os consumidores

## 2. Schema e migration

- [x] 2.1 `backend/src/shared/database/schema/engine.ts`: coluna `prompt` (`encryptedText`, nula) em `engine_response_trace` (D1, D7)
- [x] 2.2 `npm run db:generate -w backend` e conferir que `git status backend/drizzle` só tem a migration nova (`ADD COLUMN`, sem default)
- [x] 2.3 Revisão do `guardiao-migracoes`

## 3. Gravação no motor

- [x] 3.1 `engine/response-trace.ts`: tipo `StoredPrompt`, limite `TRACE_LIMITS.prompt = 16000`, `storedPrompt()` com truncamento seguro (sem meio par substituto) e `buildTraceBlobs` devolvendo também o blob do prompt (D2)
- [x] 3.2 `engine/response-trace.repository.ts`: `record` grava `prompt`; `findByAssistantMessage` só devolve `prompt` quando pedido (D5)
- [x] 3.3 `engine/internal.engine.ts`: montar o objeto do prompt a partir de `system`, `model.openrouterModelId`, `outputReserve`, `past.length` e os nomes de `tools`, e passá-lo a `rememberTrace` só em `source === 'channel'` (D3)

## 4. Leitura

- [x] 4.1 `chats/chat-views.ts` e `chats/chats.service.ts`: `trace(..., { withPrompt })` com padrão falso; com `true`, devolve `AdminResponseTraceView`; prompt nulo ou ilegível vira `prompt: null` (D4, D5)
- [x] 4.2 `backoffice/agent-admin.service.ts` e `agent-admin.controller.ts`: o trace do backoffice passa `withPrompt: true`, depois da auditoria já existente
- [x] 4.3 Garantir que `chats.controller.ts` (portal) não passa `withPrompt`

## 5. Frontend (backoffice)

- [x] 5.1 `frontend/src/app/admin/tenants/[id]/agents/[agentId]/chats-tab.tsx`: bloco recolhido "Prompt enviado" com o texto, modelo, limite de saída, histórico, ferramentas e aviso de truncado; explicação quando não há prompt (D6)
- [x] 5.2 Textos nos três idiomas do admin
- [x] 5.3 Testes do frontend: bloco recolhido por padrão, abre e mostra o conteúdo, aviso de truncado, mensagem quando não há prompt

## 6. Testes do backend

- [x] 6.1 Unitários de `response-trace.ts`: truncamento no limite, sem surrogate solto, blob do prompt
- [x] 6.2 Unitário do `InternalEngine`: grava o prompt exatamente como enviado, não grava em `source: 'test'` e uma falha da gravação não afeta a resposta
- [x] 6.3 `ChatsService`: com `withPrompt` o backoffice recebe o prompt; sem ele (portal) o campo não existe nem é lido; prompt nulo e JSON ilegível viram `null`
- [x] 6.4 Integração: a retenção apaga o prompt junto com a mensagem; agente de outro tenant responde 404 e a auditoria falha dá 503 sem conteúdo

## 7. Verificação

- [x] 7.1 `npm run format:check && npm run lint && npm run typecheck && npm run depcruise`
- [x] 7.2 `npm test` e `npm run test:integration -w backend` (toca banco)
- [x] 7.3 `npm run build` (mexeu em contracts)
- [x] 7.4 Revisão: `revisor-codigo`, `auditor-multitenant`, `guardiao-migracoes` e `revisor-frontend`
- [x] 7.5 Validar em homologação: conversar com um agente interno e conferir o bloco no backoffice; conferir que o portal não mostra o prompt

> Nota (2026-12-17): tarefas 7.5 marcadas a pedido do responsável para o arquivamento; a execução delas não foi verificada nesse momento.
