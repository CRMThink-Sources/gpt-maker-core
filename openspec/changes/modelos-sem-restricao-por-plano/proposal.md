# Proposal

## Why

Hoje a CRMThink libera os mesmos modelos de IA para todos os planos, então a lista de modelos
permitidos por plano (`plan_allowed_model`) só dá trabalho: cada plano novo precisa repetir a lista,
um modelo novo exige marcá-lo em todos os planos, e o downgrade de plano ainda troca o modelo do
agente sem que isso mude nada na prática. Além disso, a restrição por plano impede que um modelo do
motor interno seja oferecido de forma simples (ver a change `modelo-inicial-agente-novo`).

## What Changes

- **BREAKING (comportamento)**: a disponibilidade de um modelo deixa de depender do plano. Um modelo
  fica disponível a um tenant quando está ativo, é atribuível (provedor permitido pelo interruptor
  `INTERNAL_ENGINE_ENABLED`) e, se for interno (`openrouter`), passa pela liberação por portal
  (que continua valendo).
- `ModelCatalogService.isAllowedForTenant` e `listAllowedForPlan` deixam de consultar
  `plan_allowed_model`; o portal lista e valida modelos sem olhar o plano do tenant. Tenant sem
  plano passa a ver os mesmos modelos que os demais.
- `AgentService` (`resolveModel`, `listAvailable`) deixa de depender do plano do tenant.
- O `AgentPlanModels` (troca de modelo no downgrade) e o aviso `MODEL_DOWNGRADED` por mudança de
  plano deixam de existir. A troca de modelo continua só na remoção de um modelo, que já migra os
  agentes para o substituto.
- Backoffice → Planos deixa de editar e exibir os modelos permitidos do plano; os contratos
  (`admin.ts`, `models.ts`) deixam de carregar o campo. Backoffice → Modelos deixa de mostrar o uso
  por plano.
- A tabela `plan_allowed_model` **não é removida** nesta change: fica sem leitura nem escrita, para
  o rollback ser barato. A remoção vai numa migration posterior.
- `plan_entitlement` (créditos, treinamentos, armazenamento) não muda.

## Capabilities

### New Capabilities

Nenhuma.

### Modified Capabilities

- `ai-model-catalog`: o requisito "Modelos permitidos por plano" é removido e substituído por
  "Disponibilidade de modelos independente do plano"; o cenário "Criar modelo" deixa de falar em
  "planos que o permitem".
- `agent-management`: a criação e a edição de agente escolhem entre os modelos disponíveis ao
  tenant (ativos e atribuíveis), e não mais entre os "permitidos pelo plano"; o cenário "Modelo não
  permitido" muda a causa.
- `payments-integration`: o cenário "Downgrade com modelo não permitido" é removido e a frase "aplica
  os modelos e limites do novo plano" passa a citar só limites.
- `admin-backoffice`: "Gestão de direitos dos planos" deixa de incluir "modelos permitidos".
- `credit-billing`: os direitos locais por plano deixam de incluir "modelos permitidos" e a lista de
  planos do tenant deixa de exibi-los; os avisos de "troca de modelo por downgrade" saem da lista.
- `openrouter-models`: a liberação por portal passa a ser a única regra de acesso a modelo interno
  (sem a parte "e o plano precisa permitir"); com a restrição desligada, todo portal tem acesso.

## Impact

- **Backend**: `models/model-catalog.service.ts`, `agents/agent.service.ts`,
  `agents/agent-plan-models.ts` (removido) e seu registro em `agents.module.ts`,
  `backoffice/plan-rights.service.ts`, `backoffice/models-admin.service.ts`,
  `notifications` (`MODEL_DOWNGRADED` e a mensagem `modelDowngraded`).
- **Contratos**: `packages/contracts/src/admin.ts` e `models.ts` (campo de modelos permitidos do
  plano). Rebuild de `@gptmaker/contracts`.
- **Frontend**: `frontend/src/app/admin/plans/page.tsx` e a tela de Modelos do backoffice.
- **Banco**: nenhuma migration; `plan_allowed_model` continua existindo, sem uso.
- **Testes de integração a ajustar**: `agent-plan-models` (removido), `agent-service`,
  `backoffice-models`, `backoffice-plans`, `model-catalog`, `openrouter-models`.
- **Operação**: antes de publicar, conferir no staging que nenhum plano usa lista diferente da
  global (hoje todos usam a mesma, segundo o operador); caso exista, a restrição some para ele.
