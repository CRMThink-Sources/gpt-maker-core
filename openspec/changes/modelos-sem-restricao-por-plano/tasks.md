# Tasks

## 1. Catálogo e agentes sem plano (backend)

- [x] 1.1 Em `models/model-catalog.service.ts`, criar `listAvailable(tenantId)` e `isAvailableToTenant(tenantId, modelId)` (ativo, não removido, `assignableProviders()`, `tenantAccessFilter`), sem `plan_allowed_model`; remover `listAllowedForPlan`, `isAllowedForTenant`, `isAllowedForPlan` e `setPlanAllowedModels`, e a limpeza de `planAllowedModel` em `remove`. Verificar com teste de integração em `model-catalog.test.ts`: modelo ativo aparece para tenant com plano, sem plano e de outro plano; inativo, removido e interno sem liberação não aparecem.
- [x] 1.2 Em `agents/agent.service.ts`, `listAvailable` e `resolveModel` usam só o catálogo (sem `planOf`); o padrão continua sempre incluído e aceito. Verificar em `agent-service.test.ts`: criar e editar agente com modelo que nenhum plano lista funciona; modelo inativo e interno sem liberação respondem `MODEL_NOT_ALLOWED`.
- [x] 1.3 Remover `agents/agent-plan-models.ts`, o registro em `agents.module.ts` e o teste `agent-plan-models.test.ts`; ajustar o comentário de `payments/subscription-events.service.ts`. Verificar que `npm run typecheck` e `npm run depcruise` passam e que um downgrade (teste de `subscription-events`, se houver) não troca o modelo do agente.
- [x] 1.3b Remover `MESSAGES.modelDowngraded` e os textos por idioma em `notifications/messages.ts`; manter o valor `MODEL_DOWNGRADED` no enum de `shared/database/schema/notifications.ts` (avisos antigos). Verificar que `db:generate` não gera migration (`git status backend/drizzle` limpo).
- [x] 1.4 Cobrir a regra nova de `openrouter-models` em `openrouter-models.test.ts`: com a restrição desligada todo portal acessa o modelo interno, mesmo sem plano; com a restrição ligada só a lista; com o motor desligado ninguém. Remover os casos "plano não permite".

## 2. Backoffice, contratos e frontend

- [x] 2.1 Em `packages/contracts/src/admin.ts` e `models.ts`, remover `allowedModelIds` de `PlanRights` e do schema de edição e remover `planAllowedModelsSchema`/`PlanAllowedModelsInput`; rodar `npm run build -w @gptmaker/contracts`. Verificar que backend e frontend compilam (`npm run typecheck`) e que enviar `allowedModelIds` num corpo antigo não gera erro de validação.
- [x] 2.2 Em `backoffice/plan-rights.service.ts`, remover a leitura e a validação de modelos, a chamada a `setPlanAllowedModels` e `modelIds` da auditoria `plan.rights_updated`. Verificar em `backoffice-plans.test.ts`: editar plano grava créditos e limites, a auditoria não traz modelos, e plano de pacote continua válido.
- [x] 2.3 Em `backoffice/models-admin.service.ts`, remover a contagem de planos por modelo e o campo na visão do modelo (e o endpoint de lista por plano, se houver em `models-admin.controller.ts`). Verificar em `backoffice-models.test.ts`.
- [x] 2.4 Em `frontend/src/app/admin/plans/page.tsx`, remover a seleção e a exibição de modelos permitidos; na tela de Modelos do backoffice, remover a coluna de planos. Verificar com teste de componente (Vitest + Testing Library) que a edição do plano não mostra modelos e que salvar envia só créditos e limites, e com `npm run build -w frontend`.

## 3. Documentação e verificação final

- [x] 3.1 Atualizar o `CLAUDE.md` (trechos de `models` e `agents` que falam em liberação por plano) e a doc afetada em `docs/` (`docs/runbook.md`, se citar modelos por plano), e conferir com `grep -rn "plan_allowed_model\|modelos permitidos" CLAUDE.md docs openspec/specs` que sobram só menções históricas.
- [ ] 3.2 Antes de publicar, no staging: conferir por SQL que `plan_allowed_model` tem a mesma lista em todos os planos (ver `design.md`, Riscos); verificar que tenant com e sem plano vê os mesmos modelos, que criar/editar agente com qualquer modelo ativo funciona e que um downgrade não troca o modelo do agente.
- [x] 3.3 Rodar o roteiro do CI: `npm run build -w @gptmaker/contracts`, `npm run format:check && npm run lint && npm run typecheck && npm run depcruise`, `npm test`, `npm run test:integration -w backend` e `npm run build`; todos passam (os 12 testes de integração já conhecidos da `develop` não contam como regressão).
