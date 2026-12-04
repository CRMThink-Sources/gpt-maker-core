# Tasks

## 1. Contratos e schema

- [ ] 1.1 Criar em `packages/contracts` os schemas zod e tipos: item do catálogo OpenRouter, parâmetros de preço, criação/edição de modelo interno, lista de tenants liberados e `AiModelView` estendido (provider, preços, `priceDrift`). Verificar com `npm run build -w @gptmaker/contracts` e testes de schema (preço inválido, créditos não inteiros).
- [ ] 1.2 Estender `schema/models.ts`: enum `provider`, colunas novas de `ai_model`, checks e índice único parcial de `openrouter_model_id`, tabela `ai_model_tenant_access` e singleton `ai_pricing_setting`. Gerar a migration com `npm run db:generate -w backend` e conferir que `git status backend/drizzle` mostra só a migration nova; auditar com o agente `guardiao-migracoes`.
- [ ] 1.3 Teste de integração da migration (Testcontainers): modelos existentes ficam `gptmaker`; check de `openrouter_model_id` e preços obrigatórios para `openrouter`; unicidade do id do OpenRouter entre não removidos; seed do singleton de preços.

## 2. Cliente do OpenRouter e sugestão de créditos

- [ ] 2.1 Implementar o cliente do catálogo (`GET /api/v1/models`) com normalização de preço (texto por token → número; ausente/inválido/negativo = indisponível), timeout, retry e circuit breaker no padrão de `gptmaker.resilience.ts`. Verificar com testes unitários de normalização e de falha/timeout.
- [ ] 2.2 Cache em Redis (TTL 5 min) com cópia obsoleta de 24 h servida com indicação quando o OpenRouter falha, e erro de domínio específico sem cópia. Verificar com testes unitários dos três cenários (cache vivo, obsoleto, vazio).
- [ ] 2.3 Implementar a função pura de sugestão de créditos com os termos da conta (mínimo 1, arredondamento para cima, preço zero). Verificar com `it.each` cobrindo o exemplo da spec (US$ 0,40/1,60 por milhão, câmbio 5,50, margem 100%, crédito R$ 0,0788 → 1 crédito) e casos de borda.
- [ ] 2.4 Implementar leitura e alteração dos parâmetros de preço com validação (positivos, margem ≥ 0), registro de autor/data e auditoria do backoffice. Verificar com testes de integração (alterar não muda custo de modelos existentes; valor inválido recusado e mantém o anterior).

## 3. Catálogo de modelos internos

- [ ] 3.1 Estender `ModelCatalogService.create/update`: cadastrar modelo interno gravando preços, contexto e `price_snapshot_at` a partir do catálogo obtido pelo servidor (ignorando preço do corpo), recusando id inexistente e duplicado; reajuste de preço gravado com confirmação explícita registrando `ai_model_cost_history`. Verificar com testes de integração dos cenários da spec.
- [ ] 3.2 Calcular `priceDrift` na listagem (preço gravado × cache atual, com sugestão recalculada; sem cache, sem aviso). Verificar com testes unitários da comparação e integração da listagem.
- [ ] 3.3 Implementar a liberação por portal: lista em `ai_model_tenant_access`, flag `restrict_to_tenants`, regra de acesso (plano permite **e** restrição) centralizada no catálogo, preservação da lista ao desligar a restrição e auditoria de quem entrou/saiu. Verificar com testes de integração: tenant liberado × não liberado, tenant liberado com plano que não permite, abrir para todos, auditoria.
- [ ] 3.4 Aplicar a guarda contra uso antes do motor: filtrar `provider = 'gptmaker'` nas listagens do portal, recusar modelo interno em `AgentService.resolveModel`, na migração de agentes ao remover modelo e em `setDefault`, e garantir que `prefferModel` nunca recebe modelo interno. Verificar com testes de integração (atribuição recusada, listagem do portal sem interno, sincronização com o GPTMaker só com modelo `gptmaker`); revisar com `guardiao-billing` e `auditor-multitenant`.

## 4. API do backoffice

- [ ] 4.1 Expor as rotas sob `@AdminAuth`: `GET /admin/models/openrouter/catalog`, extensão de `POST/PATCH /admin/models`, `GET/PUT /admin/models/:id/tenants`, `GET/PUT /admin/models/pricing-settings` (rotas literais antes de `:id`), com DTOs via `createZodDto`. Verificar com testes de integração de cada rota, incluindo recusa sem sessão de operador e que modelo restrito não é revelado.

## 5. Frontend `/admin/models`

- [ ] 5.1 Cliente de API em `frontend/src/lib` e helpers puros (preço por milhão de tokens, busca local no catálogo, estado de divergência), consultando `node_modules/next/dist/docs/` antes de qualquer código de Next. Verificar com testes unitários sem renderizar.
- [ ] 5.2 Cadastro com seletor GPTMaker/Interno: lista pesquisável do catálogo, modelos indisponíveis sinalizados, painel da conta aberta, campo de créditos pré-preenchido e ajustável, estados de erro e de catálogo indisponível. Verificar com testes de componente (Testing Library) do que o operador vê e faz.
- [ ] 5.3 Listagem com selo "Interno", contagem de portais liberados, aviso de divergência com reajuste e interruptor de restrição com seletor de tenants. Verificar com testes de componente.
- [ ] 5.4 Seção de parâmetros de preço (valor do crédito, câmbio com data e autor, margem, tokens médios) com validação. Verificar com testes de componente; rodar `revisor-frontend`.

## 6. Verificação final e documentação

- [ ] 6.1 Rodar o roteiro do CI: `npm run build -w @gptmaker/contracts`, `npm run format:check && npm run lint && npm run typecheck && npm run depcruise`, `npm test`, `npm run test:integration -w backend` e `npm run build`. Verificar que tudo passa (anotar falhas preexistentes já listadas no `CLAUDE.md`).
- [ ] 6.2 Atualizar `CLAUDE.md` (módulo `models`: modelo interno e guarda até o motor) e o runbook `docs/runbook.md` com a operação de câmbio e divergência de preço. Verificar relendo o texto contra o comportamento implementado e rodar `revisor-codigo`.
