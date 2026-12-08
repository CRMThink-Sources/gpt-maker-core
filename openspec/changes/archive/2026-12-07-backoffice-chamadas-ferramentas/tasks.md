# Tasks

## 1. Tabela e registro das chamadas

- [x] 1.1 Criar a tabela `engine_tool_call` em `backend/src/shared/database/schema/` (colunas e índices do design D1) e gerar a migration com `npm run db:generate -w backend`. Verificar: `git status backend/drizzle` mostra só a migration nova e `guardiao-migracoes` não aponta problema.
- [x] 1.2 Criar `ToolCallRepository` no módulo `engine-tools` com `record` (insert) e a leitura paginada e resumida por tenant e agente. Verificar: teste de integração (Testcontainers) grava, lê com filtros e cursor, e não devolve registro de outro tenant.
- [x] 1.3 Gravar o registro em `EngineToolboxService.run` sem esperar e com `.catch` que só loga; nome nulo em `unknown` (design D2, D3). Verificar: testes unitários cobrem sucesso, falha, timeout, `not_found` sem nome, `source: test`, falha do banco sem afetar a resposta e ausência de argumentos e retorno no que é gravado.
- [x] 1.4 Variável `ENGINE_TOOL_CALL_RETENTION_DAYS` (padrão 30, inteiro positivo) em `config/env.ts` e `.env.example`. Verificar: `env.test.ts` cobre padrão, valor válido e rejeição de zero.

## 2. Retenção

- [x] 2.1 Job `tool-call-retention` no worker, no molde de `ConversationRetentionJob` (cron horário, lock, lotes, teto de rodadas). Verificar: teste de integração apaga só o vencido e deixa o recente; teste unitário do job cobre lock ocupado e erro sem derrubar o processo.

## 3. API do backoffice

- [x] 3.1 Schemas zod de query e resposta em `packages/contracts` e `npm run build -w @gptmaker/contracts`. Verificar: testes dos schemas (limites de `limit`, filtros inválidos, período).
- [x] 3.2 Endpoint `GET admin/tenants/:id/agents/:agentId/tool-calls` em `AgentAdminController`/`AgentAdminService`, sem `agent.view`, 404 para agente de outro tenant, `measured: false` para motor GPTMaker. Verificar: testes de integração para os cenários da spec `agent-admin-view` (agente de outro tenant, GPTMaker, período vazio, filtro por resultado, ausência de `agent.view` na auditoria); `auditor-multitenant` sem achados.

## 4. Frontend

- [x] 4.1 Cliente em `frontend/src/lib/` e aba "Chamadas de ferramenta" na ficha do agente (`/admin`, `tool-calls-tab.tsx` ao lado de `usage-tab.tsx`, listada em `page.tsx`), com resumo, filtros, lista paginada e o aviso de motor sem registro. Verificar: testes de componente (lista, filtro, "carregar mais", período vazio, motor GPTMaker); `revisor-frontend` sem bloqueantes.

## 5. Fechamento

- [x] 5.1 Atualizar `docs/runbook.md` (como conferir uma chamada de ferramenta pelo backoffice e a retenção) e `CLAUDE.md` (tabela e módulo). Verificar: revisão do texto.
- [x] 5.2 CI local completo (`format:check`, `lint`, `typecheck`, `depcruise`, `npm test`, `npm run test:integration -w backend`, `npm run build`) e `especialista-openspec` confirmando as tarefas. Verificar: tudo verde; só então `/opsx:archive`.
