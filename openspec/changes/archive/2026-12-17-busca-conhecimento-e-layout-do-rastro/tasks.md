# Tasks

## 1. Contracts

- [x] 1.1 `packages/contracts/src/agent-chats.ts`: `KnowledgeLookupView` (`limit`, `nearest: number | null`, `empty: 'ABOVE_LIMIT' | 'NONE_INDEXED' | 'FAILED' | 'NO_TEXT' | null`) e `lookup: KnowledgeLookupView | null` em `ResponseTraceView` (D5)
- [x] 1.2 `npm run build -w @gptmaker/contracts`

## 2. Schema e migration

- [x] 2.1 `schema/engine.ts`: coluna `knowledge_lookup` (`jsonb`, nula) em `engine_response_trace` (D4)
- [x] 2.2 `npm run db:generate -w backend` e conferir que só a migration nova aparece (`ADD COLUMN`, sem default)
- [x] 2.3 Revisão do `guardiao-migracoes`

## 3. Busca de conhecimento

- [x] 3.1 `knowledge.types.ts`: `lookup` em `KnowledgeResult` (D3)
- [x] 3.2 `knowledge.repository.ts`: ordenar por distância e pegar os `limit` mais próximos sem filtrar a distância no SQL; manter tenant, agente e validade
- [x] 3.3 `knowledge.service.ts`: aplicar `maxDistance` em memória e preencher `lookup` (`ABOVE_LIMIT`, `NONE_INDEXED`, `FAILED`, `NO_TEXT`); sem texto da pergunta em log
- [x] 3.4 `ConversationHistoryService.lastAssistantMessage(tenantId, agentId, contextId, since)` (D2)
- [x] 3.5 `internal.engine.ts`: montar a consulta com contexto para mensagem curta (D1) e passar `found.lookup` ao rastro

## 4. Rastro

- [x] 4.1 `response-trace.ts` e `response-trace.repository.ts`: gravar e ler `knowledge_lookup` (valor ausente ou fora do formato vira `null`)
- [x] 4.2 `chats/chat-views.ts` e `chats.service.ts`: expor `lookup` no portal e no backoffice

## 5. Frontend

- [x] 5.1 `Modal` com `size="wide"`; a janela do rastro o usa (D6)
- [x] 5.2 Cartão de resumo com contagens e o motivo da busca vazia
- [x] 5.3 Botão "Copiar" nos blocos longos, com confirmação e tolerância a falha da área de transferência
- [x] 5.4 Textos nos três idiomas (resumo, motivos, copiar, copiado)
- [x] 5.5 Testes: resumo com cada motivo, sem `lookup` (resposta antiga), copiar, portal sem a seção de prompt

## 6. Testes do backend

- [x] 6.1 Unitário do serviço de conhecimento: `ABOVE_LIMIT`, `NONE_INDEXED`, `FAILED`, `NO_TEXT` e busca com trechos
- [x] 6.2 Unitário da montagem da consulta: curta com contexto, longa sem, sem pergunta anterior, pergunta de sessão anterior ignorada, corte em 300 caracteres
- [x] 6.3 Integração: a consulta com contexto acha o trecho que a mensagem curta sozinha não achava; o rastro grava `lookup`; isolamento por tenant e agente continua
- [x] 6.4 `ChatsService`: `lookup` nulo e formato inválido viram `null`

## 7. Verificação

- [x] 7.1 `npm run format:check && npm run lint && npm run typecheck && npm run depcruise`
- [x] 7.2 `npm test`, `npm run test:integration -w backend` e `npm run build`
- [x] 7.3 Revisões: `revisor-codigo`, `guardiao-migracoes`, `auditor-multitenant`, `revisor-frontend`
- [x] 7.4 Validar em homologação: mensagens curtas passam a achar trechos; o resumo explica as respostas vazias

> Nota (2026-12-17): tarefas 7.4 marcadas a pedido do responsável para o arquivamento; a execução delas não foi verificada nesse momento.
