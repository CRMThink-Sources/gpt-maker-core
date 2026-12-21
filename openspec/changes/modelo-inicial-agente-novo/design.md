# Design

## Context

Motivação em `proposal.md`; requisitos em `specs/ai-model-catalog/spec.md`. Estado atual:

- `ai_model.is_default` marca o padrão (índice único parcial: um só modelo não removido).
  `setDefault` recusa provedor diferente de `gptmaker` (`internalNotDefault`).
- `AgentService.resolveModel` sem `modelId` usa o padrão; com `modelId`, exige modelo ativo,
  atribuível e disponível ao tenant. `listAvailable` sempre inclui o padrão e o marca
  `isDefault: true`; o formulário (`agent-fields.tsx`) pré-seleciona esse item.
- Depois de `modelos-sem-restricao-por-plano`, "disponível ao tenant" é
  `ModelCatalogService.isAvailableToTenant(tenantId, modelId)` (ativo, atribuível, liberação por
  portal), sem plano.

## Goals / Non-Goals

**Goals:**
- Agente novo nasce no modelo inicial quando o tenant pode usá-lo; caso contrário, no padrão.
- O padrão e todos os seus usos (downgrade/remoção, sandbox de funções) ficam intocados.

**Non-Goals:**
- Trocar o modelo de agentes existentes quando a marca muda.
- Escolher o modelo inicial por tenant ou por função/template.
- Permitir modelo interno como padrão ou como substituto na remoção (regras de `openrouter-models`).

## Decisions

**D1. Coluna nova `is_default_for_new_agents` em `ai_model`, com índice único parcial.**
Mesmo desenho do `is_default` (`boolean not null default false`, índice único `where
is_default_for_new_agents and deleted_at is null`), garantindo no banco o "no máximo um". A migration
sai de `npm run db:generate -w backend`; é aditiva e a coluna nasce `false`, então o deploy não
muda nenhum comportamento até alguém marcar um modelo.
*Alternativa descartada:* tabela de configuração com o id do modelo. Mais flexível, mas é uma
segunda fonte de verdade a manter em sincronia com remoção e inativação; a coluna reaproveita as
travas que o padrão já tem.

**D2. A marca é independente do padrão; um modelo pode ter as duas.**
O mesmo modelo GPTMaker pode ser padrão e inicial. `setDefault` não toca na marca nova, e a marca
nova não toca no padrão. Isso mantém `setDefault` e o fallback exatamente como estão.

**D3. Serviço: `setInitialForNewAgents(id | null, actor)` e `resolveInitialFor(tenantId)`.**
- `setInitialForNewAgents` abre transação, trava a linha (`for update`), valida (existe, ativo, não
  removido, `!lacksTools`), limpa a marca anterior e marca o novo; com `null`, só limpa. A auditoria
  é gravada pelo `ModelsAdminService`, como as demais ações do backoffice.
- `resolveInitialFor(tenantId)` devolve o modelo marcado se `isAvailableToTenant` for verdadeiro, ou
  `undefined`. `AgentService` o usa em `resolveModel` (sem `modelId`: inicial, senão padrão) e em
  `listAvailable` (o inicial já aparece na lista pelo mesmo filtro de disponibilidade; só ganha
  `isInitial: true`, e só quando `resolveInitialFor` o devolve para aquele tenant).
- `deactivate` e `remove` recusam o modelo marcado (`MODEL_IS_INITIAL`), no mesmo ponto em que
  recusam o padrão.

**D4. Contrato: `AvailableModel.isInitial` e `isInitialForNewAgents` na visão do admin.**
`AvailableModel` (`agents.ts`) ganha `isInitial: boolean`; a visão de modelo do backoffice
(`admin.ts`) ganha `isDefaultForNewAgents`. O formulário pré-seleciona
`models.find(isInitial) ?? models.find(isDefault) ?? models[0]`.

**D5. Backoffice: `POST /admin/models/:id/initial` e `DELETE /admin/models/initial`.**
`@AdminAuth('ADMIN')`, no mesmo controller do `:id/default`. A tela de Modelos mostra o selo
"Inicial" e a ação "Inicial para agentes novos" (visível para modelo ativo e com ferramentas ou
capacidade desconhecida), com "Remover marca" no modelo marcado.

**D6. `lacksTools` bloqueia a marca, mas não a remove depois.**
O catálogo pode ser atualizado e mudar `supports_tools` do modelo já marcado. Nesse caso a marca
fica e `AgentView.toolsWarning`/`MODEL_LACKS_TOOLS` já protegem a criação de intenção; o backoffice
mostra o aviso de capacidade que já existe para o modelo.

## Risks / Trade-offs

- [Modelo interno cria agente que depende do motor interno funcionando] → marcar no staging
  primeiro e criar um agente novo de ponta a ponta (função publicada, intenções, canal); desmarcar
  é o rollback e não mexe em agentes existentes.
- [Agentes novos de tenants sem acesso passam a depender do fallback] → coberto por spec e teste:
  motor desligado ou portal sem liberação resolve para o padrão GPTMaker, sem erro.
- [Custo por resposta diferente na criação] → o formulário já exibe o custo de cada modelo; o
  inicial interno só vale para quem o pode usar.
- [Duas marcas confundem o operador] → rótulos distintos ("Padrão (fallback)" e "Inicial para
  agentes novos") e texto de ajuda na tela.

## Migration Plan

1. Pré-requisito: `modelos-sem-restricao-por-plano` aplicada e arquivada.
2. Deploy no staging com a migration (coluna nasce `false`); verificar que nada muda.
3. No staging, marcar o modelo interno, criar agente novo e conferir que responde pelo motor
   interno; testar com portal fora da liberação (cai no padrão).
4. Produção por release normal; marcar o modelo no backoffice quando for a hora.
5. Rollback: desmarcar no backoffice (ou redeploy da tag anterior; a coluna fica sem uso).
