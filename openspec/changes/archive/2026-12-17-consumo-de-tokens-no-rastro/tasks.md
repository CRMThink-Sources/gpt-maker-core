# Tasks

## 1. Contracts

- [x] 1.1 `packages/contracts/src/agent-chats.ts`: `ResponseUsageView` (`model`, `promptTokens`, `completionTokens`, `embeddingTokens`, `estimatedCostUsd`, `reportedCostUsd: number | null`) e `usage: ResponseUsageView | null` em `AdminResponseTraceView`; `ResponseTraceView` não muda (D3, D5)
- [x] 1.2 `npm run build -w @gptmaker/contracts`

## 2. Backend

- [x] 2.1 `response-trace.repository.ts`: `findByAssistantMessage` devolve também `messageId` (D2)
- [x] 2.2 `chats.repository.ts`: `usageOf(tenantId, agentId, messageId)` com junção em `ai_model`, filtrando tenant e agente, convertendo `numeric` em número (D1)
- [x] 2.3 `chats.service.ts`: `adminTrace` chama `usageOf`; `trace` do portal não (D3, D4)

## 3. Frontend (backoffice)

- [x] 3.1 `response-trace-modal.tsx`: seção "Consumo" ligada só com `showPrompt`, com explicação quando `usage` for nulo (D6)
- [x] 3.2 Textos em pt-BR, en e es
- [x] 3.3 Testes: números e modelo, reportado ausente, consumo indisponível, portal (sem `showPrompt`) não mostra a seção mesmo com o campo

## 4. Testes do backend

- [x] 4.1 Unitário do `ChatsService`: `adminTrace` traz o uso; `trace` não chama `usageOf` nem tem o campo; uso ausente vira `null`
- [x] 4.2 Integração: backoffice recebe o consumo de uma resposta com `engine_usage`; o portal não; uso de outro tenant ou agente com o mesmo `message_id` nunca aparece; sem registro, `usage` é nulo

## 5. Verificação

- [x] 5.1 `npm run format:check && npm run lint && npm run typecheck && npm run depcruise`
- [x] 5.2 `npm test`, `npm run test:integration -w backend` e `npm run build`
- [x] 5.3 Revisões: `revisor-codigo`, `auditor-multitenant`, `revisor-frontend`
- [x] 5.4 Validar em homologação: abrir o rastro de uma resposta no backoffice e conferir o consumo; conferir que o portal não mostra

> Nota (2026-12-17): tarefas 5.4 marcadas a pedido do responsável para o arquivamento; a execução delas não foi verificada nesse momento.
