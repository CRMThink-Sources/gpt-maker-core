## 1. Dados

- [x] 1.1 Schema: coluna `rounds` (jsonb, nula) em `engine_response_trace` e tabela `engine_failure_trace` (única por tenant e `message_id`); `npm run db:generate -w backend` e conferir só a migration esperada
- [x] 1.2 `ResponseTraceRepository`/novo `EngineFailureRepository`: gravar rodadas com a resposta, upsert da falha somando `attempts`, `markHandedOff`, leitura por diálogo e intervalo de tempo
- [x] 1.3 Job `conversation-retention`: apagar `engine_failure_trace` pela retenção do histórico

## 2. Motor

- [x] 2.1 `converse` acumula as rodadas (`finishReason`, tokens, duração, ferramentas pedidas, etapa) e `reply` as passa ao `rememberTrace`
- [x] 2.2 `reply` grava a falha sem esperar e relança o mesmo erro; mapa de `OpenRouterChatError`/`EngineError` para os códigos de motivo; limite de custo e áudio ignorado não gravam
- [x] 2.3 Porta `markHandedOff` exportada pelo `index.ts` do `engine` e chamada pelo `DeliveryFailureHandler` depois de transferir (só atualiza o registro existente)

## 3. API e contratos

- [x] 3.1 `@gptmaker/contracts`: `TraceRoundView`, `rounds` em `AdminResponseTraceView`, lista `failures` na página de mensagens (categoria no portal; código, rodadas e ferramentas no backoffice)
- [x] 3.2 `ChatsService`: devolver as falhas do intervalo de cada página; tenant sempre pela sessão (404 entre tenants); auditoria `agent.chats.view` antes no backoffice

## 4. Frontend

- [x] 4.1 Janela do rastro: seção "Chamadas ao modelo" (admin), estado "não gravado" para respostas antigas; portal sem a seção
- [x] 4.2 Lista de conversas: aviso de falha no ponto do tempo, categoria no portal e código no backoffice, com abertura do detalhe
- [x] 4.3 i18n pt-BR, en e es (`chats.json` e do backoffice) e testes de componente

## 5. Testes e verificação

- [x] 5.1 Unitários: mapa de motivos, acúmulo de rodadas, formato do item de falha
- [x] 5.2 Integração (Docker): falha grava e soma tentativas; marca de transferência liga ao `message_id` real; retenção; isolamento entre tenants; auditoria antes da resposta
- [x] 5.3 `npm run build -w @gptmaker/contracts`, format:check, lint, typecheck, depcruise e `npm test`
- [x] 5.4 No staging, repetir a conversa que falhou e conferir no portal e no backoffice o aviso, o motivo e as rodadas
- [x] 5.5 Atualizar `CLAUDE.md` (módulos `engine` e `chats`) e arquivar a change

> Nota (2026-12-17): tarefas 5.2, 5.4, 5.5 marcadas com a confirmação do responsável de que a change foi aplicada e testada.
