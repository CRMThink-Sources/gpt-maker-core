# Tasks

## 1. Banco e catálogo (backend)

- [x] 1.1 Pré-requisito: confirmar que `modelos-sem-restricao-por-plano` está aplicada e arquivada (`openspec list`), e que `isAvailableToTenant(tenantId, modelId)` existe em `model-catalog.service.ts`. Verificar com `grep -n "isAvailableToTenant" backend/src/modules/models/model-catalog.service.ts`.
- [x] 1.2 Em `shared/database/schema/models.ts`, adicionar `isDefaultForNewAgents` (`is_default_for_new_agents`, `boolean not null default false`) com índice único parcial `where is_default_for_new_agents and deleted_at is null`; rodar `npm run db:generate -w backend`. Verificar que `git status backend/drizzle` mostra só a migration nova (e seu `meta/`) e que a coluna nasce `false`.
- [x] 1.3 Em `ModelCatalogService`, criar `setInitialForNewAgents(id | null)` (transação com `for update`; exige ativo, não removido e `!lacksTools`; limpa a marca anterior) e `resolveInitialFor(tenantId)` (modelo marcado se `isAvailableToTenant`, senão `undefined`); `deactivate` e `remove` recusam o modelo marcado com `MODEL_IS_INITIAL`. Verificar em `model-catalog.test.ts`: marca única, troca desmarca o anterior, recusa inativo/removido/`supports_tools = false`, recusa desativar e remover o marcado, `setDefault` continua recusando modelo interno e não altera a marca.
- [x] 1.4 Em `agents/agent.service.ts`, `resolveModel` sem `modelId` usa `resolveInitialFor(tenantId)` e cai no padrão; `listAvailable` marca `isInitial` no item correspondente. Verificar em `agent-service.test.ts`: tenant com acesso nasce no inicial interno; motor desligado, portal sem liberação e modelo inativo caem no padrão GPTMaker sem erro; modelo escolhido no formulário prevalece; agente existente não muda ao trocar a marca.

## 2. Backoffice, contratos e frontend

- [x] 2.1 Em `packages/contracts`, adicionar `isInitial: boolean` em `AvailableModel` (`agents.ts`) e `isDefaultForNewAgents: boolean` na visão de modelo do admin (`admin.ts`); `npm run build -w @gptmaker/contracts`. Verificar que `npm run typecheck` passa em backend e frontend.
- [x] 2.2 Em `backoffice/models-admin.controller.ts` e `models-admin.service.ts`, criar `POST /admin/models/:id/initial` e `DELETE /admin/models/initial` (`@AdminAuth('ADMIN')`) com auditoria (`model.initial_set`/`model.initial_cleared`: só ids, autor e data) e a marca na visão do modelo. Verificar em `backoffice-models.test.ts`: `ADMIN` marca e desmarca, `SUPPORT` recebe 403, a auditoria é gravada e o erro `MODEL_IS_INITIAL` aparece ao desativar/remover.
- [x] 2.3 Em `frontend/src/app/app/agents/agent-fields.tsx`, pré-selecionar `models.find(isInitial) ?? models.find(isDefault) ?? models[0]`. Verificar com teste de componente (Vitest + Testing Library): com modelo inicial, ele vem selecionado; sem ele, o padrão; o usuário ainda troca de modelo.
- [x] 2.4 Em `frontend/src/app/admin/models/page.tsx`, mostrar o selo "Inicial" e as ações "Inicial para agentes novos" / "Remover marca inicial" com texto de ajuda que diferencia "Padrão (fallback)"; desabilitar desativar/remover no modelo marcado. Verificar com teste de componente das ações e `npm run build -w frontend`.

## 3. Documentação e verificação final

- [x] 3.1 Atualizar o `CLAUDE.md` (trecho de `models`/`agents`: o conceito de modelo inicial e a regra de queda para o padrão) e conferir com `grep -n "inicial para agentes novos" CLAUDE.md`.
- [ ] 3.2 No staging: com `INTERNAL_ENGINE_ENABLED=true`, marcar um modelo interno e criar um agente novo de ponta a ponta (função publicada, intenções, mensagem de teste); verificar que ele responde pelo motor interno (`engine_usage`), que portal fora da liberação cai no padrão e que desmarcar devolve agentes novos ao padrão.
- [x] 3.3 Rodar o roteiro do CI: `npm run build -w @gptmaker/contracts`, `npm run format:check && npm run lint && npm run typecheck && npm run depcruise`, `db:generate` sem diff pendente, `npm test`, `npm run test:integration -w backend` e `npm run build`; todos passam.
