# Design

## Context

Motivação em `proposal.md`. Hoje a regra "modelo disponível ao tenant" é a interseção de três
coisas, todas em `ModelCatalogService`:

1. o modelo está em `plan_allowed_model` para o plano do tenant (`listAllowedForPlan`,
   `isAllowedForTenant`);
2. o modelo está ativo e o provedor é atribuível (`assignableProviders()`, que depende de
   `INTERNAL_ENGINE_ENABLED`);
3. para modelo interno, o portal passa por `tenantAccessFilter` (liberação por portal).

Além do portal, quem lê a regra por plano é: `AgentService` (`listAvailable` e `resolveModel`), o
`AgentPlanModels` (troca de modelo no downgrade, ligado a `TenantLifecycle.onAccessChanged`), o
backoffice (`PlanRightsService` grava e lê a lista por plano; `ModelsAdminService` mostra em
quantos planos o modelo está) e a tela `admin/plans`. O modelo padrão do catálogo já é "sempre
permitido" (ignora o plano), então o fallback não muda.

## Goals / Non-Goals

**Goals:**
- Pontos 2 e 3 continuam valendo; o ponto 1 deixa de existir, sem mudar o que o cliente vê hoje
  (todos os planos têm a mesma lista).
- Reversível por rollback de deploy, sem migration destrutiva.

**Non-Goals:**
- Remover a tabela `plan_allowed_model` ou o valor `MODEL_DOWNGRADED` do enum (fica para depois).
- Mudar créditos, limites de treinamento ou armazenamento por plano (`plan_entitlement`).
- Mudar a liberação por portal, o modelo padrão ou o modelo inicial de agente novo (esta última é
  a change `modelo-inicial-agente-novo`).

## Decisions

**D1. Disponibilidade vira um filtro único no catálogo, sem parâmetro de plano.**
`ModelCatalogService` ganha `listAvailable(tenantId)` (ativos, `assignableProviders()`,
`tenantAccessFilter(tenantId)`) e `isAvailableToTenant(tenantId, modelId)`; ambos reaproveitam as
mesmas condições que `listAllowedForPlan`/`isAllowedForTenant` já aplicavam, só sem o `join` em
`plan_allowed_model`. `AgentService` usa só esses dois, e `resolveModel` deixa de chamar
`planOf(tenantId)`. O padrão continua entrando em `listAvailable` do agente por `byId.set`, como
hoje, para o fallback aparecer mesmo se ficar fora do filtro.
*Alternativa descartada:* manter `listAllowedForPlan` e fazer o backoffice marcar todos os modelos
em todos os planos. Mantém o trabalho manual e deixa modelo novo invisível até alguém marcá-lo.

**D2. A tabela `plan_allowed_model` fica, sem leitura e sem escrita.**
Os métodos que a escrevem (`setPlanAllowedModels` e a limpeza em `remove`) saem junto com a tela. Como
nada lê a tabela, ela pode ficar com linhas velhas sem efeito. Rollback de deploy volta a ler as
linhas antigas, que seguem corretas. A migration que remove a tabela entra numa change posterior,
depois de um ciclo estável em produção.
*Alternativa descartada:* dropar a tabela agora. Faz o rollback exigir restaurar dados.

**D3. `AgentPlanModels` é removido; `MODEL_DOWNGRADED` fica no enum, mas ninguém mais o envia.**
Sem restrição por plano, `enforce` nunca encontra agente fora do permitido. O valor do enum e o
rótulo em `admin/tenants/[id]/page.tsx` continuam, porque `notification_log` guarda avisos antigos
desse tipo e a tela precisa exibi-los. A mensagem `modelDowngraded` em `messages.ts` também sai
(só o enviador a usava); um aviso antigo já tem o texto gravado.
Efeito colateral aceito: modelo **inativado** (não removido) continua em agente que já o usa, como a
spec `ai-model-catalog` já dizia; só `remove` migra para substituto.

**D4. Contratos: o campo sai, a entrada antiga é ignorada.**
`allowedModelIds` sai de `PlanRights` e do schema de edição em `admin.ts`; `planAllowedModelsSchema`
sai de `models.ts` junto com o endpoint de listar/gravar por plano em `models-admin.controller.ts`,
se existir. O zod descarta chaves desconhecidas, então um cliente do backoffice ainda não
atualizado que envie `allowedModelIds` não quebra. A auditoria da edição de plano deixa de gravar
`modelIds`.

**D5. Liberação por portal: com a restrição desligada, todo portal tem acesso.**
É a leitura direta da nova spec de `openrouter-models`. Antes, "restrição desligada" ainda exigia o
plano; agora só vale o interruptor do ambiente. Ligar `INTERNAL_ENGINE_ENABLED` num ambiente sem
nenhum modelo interno restrito abre o modelo a todos. Isso é aceito e coberto em Riscos.

## Risks / Trade-offs

- [Modelo interno liberado a todos ao desligar a restrição] → o operador já controla a lista por
  portal; na produção, deixar a restrição **ligada** até a hora de abrir. Conferir no staging antes
  de publicar.
- [Algum plano com lista diferente da global] → antes do deploy, consultar `plan_allowed_model` e
  confirmar que todas as listas são iguais à lista de modelos ativos; se não forem, decidir caso a
  caso, porque a restrição desse plano deixa de existir.
- [Rollback depois de o operador cadastrar modelo novo] → o modelo novo não estaria em
  `plan_allowed_model`; ao reverter, ficaria invisível. Mitigação: rollback é raro e o modelo
  aparece de novo com uma nova marcação nos planos.
- [Testes de integração presos ao comportamento antigo] → reescrever `agent-service`,
  `backoffice-models`, `backoffice-plans`, `model-catalog` e `openrouter-models`, e apagar
  `agent-plan-models`. A cobertura de "modelo interno sem liberação por portal" é mantida.

## Migration Plan

1. Deploy no staging (`develop`) e verificar: tenant com e sem plano lista os mesmos modelos; criar
   e editar agente com modelo antes "não permitido pelo plano"; tela de Planos sem a seleção de
   modelos; downgrade de plano não troca o modelo do agente.
2. Produção (`master`) por release normal. Sem migration de banco, sem passo manual.
3. Rollback: redeploy da tag anterior (`plan_allowed_model` está intacta).
4. Change posterior: migration que remove `plan_allowed_model`.
