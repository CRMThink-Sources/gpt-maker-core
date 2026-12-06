# Tasks

## 1. Contratos

- [x] 1.1 Criar em `packages/contracts/src/admin-agent.ts` (reexportado pelo `index.ts`) os schemas e tipos da ficha do agente (configuração, treinamentos, intenções, funções) e do uso (`measured`, série por dia, totais, margem, `source`), com teste de contrato que valida exemplos válidos e inválidos; verificar com `npx vitest run` em `packages/contracts` e `npm run build -w @gptmaker/contracts`

## 2. Backend

- [x] 2.1 Criar `AgentAdminService` no módulo `backoffice` que monta a ficha e o conteúdo treinado por `id` + `tenantId` (404 uniforme, sem removidos, sem texto integral) e verificar com teste de integração em `test/integration/` (agente do tenant, de outro tenant, removido, interno sem espelho)
- [x] 2.2 Gravar a auditoria `agent.view` antes de devolver a ficha, falhando a requisição se a gravação falhar, e verificar com teste de integração (registro criado com operador, tenant e agente, sem conteúdo; falha de auditoria não entrega a ficha)
- [x] 2.3 Implementar o cálculo de uso, custo e margem por dia e total (`engine_usage` + `credit_ledger` + parâmetros de preço exportados pelo `index.ts` de `models`), separando `channel` e `test`, com `measured: false` para GPTMaker, e verificar com teste unitário da conta e teste de integração (interno com uso, só teste, período vazio, GPTMaker)
- [x] 2.4 Expor `GET /admin/tenants/:id/agents/:agentId` e `GET /admin/tenants/:id/agents/:agentId/usage?from&to` com `@AdminAuth` e DTO por zod, e verificar com teste de integração de acesso (sem login 401, outro tenant 404, uso não gera `agent.view`)
- [x] 2.5 Rodar `auditor-multitenant` e `guardiao-billing` no diff do backend e verificar que não há achado aberto

## 3. Frontend

- [x] 3.1 Criar `lib/` com o cliente dos dois endpoints e a página `/admin/tenants/[id]/agents/[agentId]` com as abas Configuração, Conteúdo treinado e Uso e custo (estado "sem medição" e período vazio), e verificar com teste de componente (abas, ausência de controles de edição, estado sem medição, erro 404)
- [x] 3.2 Adicionar o link da lista de agentes do tenant para a página nova e o rótulo legível de `agent.view` na tela de Auditoria, e verificar com teste de componente de cada um
- [x] 3.3 Rodar `revisor-frontend` no diff do frontend e verificar que não há achado aberto

## 4. Documentação e fechamento

- [x] 4.1 Documentar em `docs/runbook.md` e no `CLAUDE.md` o acesso do operador ao conteúdo do agente e a auditoria `agent.view`, e verificar que os textos citam os dois endpoints
- [x] 4.2 Rodar o CI local completo (`build` de contracts, `format:check`, `lint`, `typecheck`, `depcruise`, `npm test`, `test:integration -w backend`, `npm run build`) e verificar que tudo passa, exceto o ruído pré-existente já documentado
