# Proposal

## Why

O OpenRouter informa, para cada modelo, o que ele suporta (`supported_parameters`, como `tools`, `reasoning` e `structured_outputs`, e as modalidades de entrada e saída). Hoje o cadastro de modelo interno descarta essa informação. O operador escolhe o modelo só por preço e contexto, e pode cadastrar um modelo que não chama ferramentas. Um agente com intenções ativas que use esse modelo fica sem conseguir executá-las, e ninguém é avisado.

## What Changes

- O catálogo do OpenRouter passa a trazer as capacidades de cada modelo (`supportsTools`, `capabilities`, modalidades de entrada e saída), lidas de `supported_parameters` e `architecture`.
- O cadastro de modelo interno grava, junto com a foto de preço, a foto das capacidades (lida pelo servidor, nunca enviada pela tela). Modelos do GPTMaker ficam sem capacidades (`null`): não há dado confiável sobre eles.
- O backoffice mostra as capacidades como selos no formulário de cadastro, na busca do catálogo e na tabela de modelos.
- A ação de atualizar o preço gravado passa a atualizar também as capacidades, e a listagem sinaliza quando o catálogo diverge do que está gravado.
- **Aviso:** o backoffice (visão do agente do portal) e o portal do cliente avisam quando um agente tem intenções ativas e o modelo atual não suporta ferramentas.
- **Bloqueio:** o sistema recusa atribuir a um agente com intenções ativas um modelo que se sabe não suportar ferramentas (criação, edição e migração de modelo removido). Pelo mesmo motivo, recusa ativar ou criar intenção em agente cujo modelo não suporta ferramentas.
- **BREAKING:** nenhuma para modelos e agentes existentes. Modelos internos já cadastrados ficam com capacidades desconhecidas até a atualização; capacidade desconhecida nunca bloqueia nem avisa.

## Capabilities

### New Capabilities

Nenhuma.

### Modified Capabilities

- `openrouter-models`: o catálogo e o cadastro passam a incluir as capacidades do modelo, com exibição, atualização e divergência.
- `agent-engine-tools`: aviso e bloqueio quando o modelo do agente não suporta ferramentas e há intenções ativas.

## Impact

- `packages/contracts`: `OpenRouterCatalogItem`, a visão de modelo do backoffice e do portal, a visão do agente (aviso) e os erros novos.
- `backend/src/shared/database/schema/models.ts` e uma migration nova em `backend/drizzle/`.
- `backend/src/modules/models/openrouter/openrouter.normalize.ts`, `model-catalog.service.ts`, `internal-model.service.ts`, `price-drift.ts`.
- `backend/src/modules/agents/agent.service.ts` (checagem na atribuição) e `backend/src/modules/intentions/intention.service.ts` (checagem ao criar ou ativar intenção). O módulo `agents` consulta `agent_intention` pelo schema, sem importar `intentions` (evita ciclo).
- Frontend: `frontend/src/app/admin/models/` (formulário, tabela, dialog de atualização), visão do agente em `/admin/tenants/[id]/agents/[agentId]` e a tela de agentes do portal em `/app`.
- Sem mudança de custo, débito de créditos ou comportamento dos agentes do GPTMaker.
