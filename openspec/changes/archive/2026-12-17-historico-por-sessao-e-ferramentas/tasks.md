## 1. Banco

- [x] 1.1 Coluna `session_started_at` (timestamptz, nula) em `dialogState` no schema; `npm run db:generate -w backend`, conferir que `git status backend/drizzle` só tem a migration nova
- [x] 1.2 `guardiao-migracoes` sobre a migration

## 2. Sessão do diálogo

- [x] 2.1 Repositório/serviço que marca o início da sessão (upsert em `dialog_state` sem tocar `human_active`, avançando só se nulo ou mais antigo que 60 s) e lê a marca por `(tenantId, dialogId)`
- [x] 2.2 `BotEventsService.onJoinChat` chama a marcação antes do `handoff.stop`, sem falhar o evento se a marcação falhar (só log)
- [x] 2.3 Testes: marca nova, evento repetido dentro da janela, diálogo sem linha em `dialog_state`, isolamento por tenant

## 3. Histórico por sessão

- [x] 3.1 `ConversationHistoryRepository.recent` e `ConversationHistoryService.load` com `since?: Date` (filtro `created_at >= since`)
- [x] 3.2 `InternalEngine.reply` lê a marca (só `source = 'channel'`, `dialogId` a partir do `contextId`) e passa `since`
- [x] 3.3 Testes de integração: sessão reaberta no mesmo diálogo não vê o anterior; diálogo sem marca e teste do agente mantêm o histórico inteiro

## 4. Resultado de ferramenta no histórico

- [x] 4.1 `ENGINE_TOOLBOX.run` devolve `{ content, reusable }`; ajustar `EngineToolboxService`, `InternalEngine.converse` e os testes de `engine-tools`
- [x] 4.2 `converse` acumula os resultados reutilizáveis (consulta ao CRM, `ok`); `reply` grava uma linha `TOOL` por ferramenta (`"<nome>\n<resultado>"`, truncado em 2000 caracteres, sem argumentos), junto do par USER/ASSISTANT
- [x] 4.3 `loadToolResults(tenantId, agentId, dialogKey, since)`: `TOOL` da sessão, só o mais recente por nome
- [x] 4.4 `buildSystemPrompt` com o bloco delimitado (informação, não instrução; consultar de novo só se houver algo novo) e desconto no orçamento de contexto; teste unitário do prompt
- [x] 4.5 Testes de integração: 2ª mensagem recebe o resultado da 1ª no prompt; ferramenta com falha não é guardada; resultado grande é truncado; o conteúdo `TOOL` fica cifrado e fora do log

## 5. Verificação e documentação

- [x] 5.1 `CLAUDE.md` (seções `engine` e `channel`) e `docs/runbook.md` com a sessão do diálogo e o histórico de ferramentas
- [x] 5.2 Conferir que o motor lê as linhas por papel (rollback seguro) e que o job de retenção apaga as `TOOL`
- [x] 5.3 Fluxo do CI: contracts, `format:check`, `lint`, `typecheck`, `depcruise`, `npm test` e os testes de integração de `engine`, `channel` e `engine-tools`
- [x] 5.4 `revisor-codigo`, `auditor-multitenant` e `especialista-openspec`; depois `/opsx:archive`
