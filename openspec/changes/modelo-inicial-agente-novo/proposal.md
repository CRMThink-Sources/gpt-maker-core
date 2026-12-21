# Proposal

## Why

A CRMThink quer que agentes novos já nasçam no motor interno, mas hoje isso é impossível: o modelo
padrão do catálogo é o fallback de todo agente (downgrade, remoção de modelo, sandbox de funções)
e por isso nunca pode ser interno (`setDefault` recusa). Tornar o padrão interno faria o motor
interno virar o fallback universal, inclusive onde ele está desligado ou não liberado. É preciso
separar "modelo com que um agente novo começa" de "modelo de fallback".

## What Changes

- Novo conceito no catálogo: **modelo inicial de agente novo**, uma marca separada do "padrão", de
  no máximo um modelo, que **pode ser interno**.
- O padrão do catálogo continua sendo o fallback universal e continua só podendo ser do GPTMaker;
  `setDefault`, o sandbox de funções, a remoção com substituto e o tratamento de agente sem modelo
  não mudam.
- Na criação de agente, o modelo vem do formulário. O formulário do portal pré-seleciona o modelo
  inicial quando o tenant pode usá-lo; sem modelo informado (API), vale a mesma regra, e se o
  modelo inicial não puder ser usado pelo tenant (motor interno desligado, portal sem liberação,
  modelo inativo), cai no padrão GPTMaker.
- A lista de modelos do portal passa a indicar qual é o modelo inicial.
- Backoffice → Modelos ganha a ação "Inicial para agentes novos" (com auditoria) e um selo na
  linha do modelo. A marca é única: marcar um modelo desmarca o anterior; também dá para desmarcar,
  voltando ao padrão GPTMaker.
- O modelo marcado como inicial **não pode ser desativado nem removido** enquanto a marca existir,
  como o padrão. Modelo sem suporte a ferramentas (`supports_tools = false`) **não pode ser**
  marcado, porque os agentes criados a partir das funções publicadas têm intenções.
- **BREAKING**: nenhuma. Sem marca, tudo se comporta como hoje.
- Esta change depende de `modelos-sem-restricao-por-plano` (a disponibilidade do modelo inicial
  usa só motor ligado e liberação por portal, não plano). Aplicar e arquivar aquela antes.

## Capabilities

### New Capabilities

Nenhuma.

### Modified Capabilities

- `ai-model-catalog`: novo requisito "Modelo inicial de agente novo" (marca única, pode ser
  interno, fallback ao padrão, proteção contra desativar/remover, ação no backoffice, indicação na
  lista do portal). Não altera os requisitos existentes, para não colidir com a change anterior.

## Impact

- **Banco**: nova coluna `is_default_for_new_agents boolean not null default false` em `ai_model`,
  com índice único parcial (um só modelo marcado e não removido). Migration nova via
  `npm run db:generate -w backend`; nunca editar migrations existentes.
- **Backend**: `models/model-catalog.service.ts` (marcar/desmarcar, guardas de desativar/remover,
  resolução do modelo inicial), `agents/agent.service.ts` (`resolveModel`, `listAvailable`),
  `backoffice/models-admin.controller.ts` e `models-admin.service.ts` (endpoint e auditoria).
- **Contratos**: `AvailableModel` (`agents.ts`) e a visão de modelo do admin (`admin.ts`) ganham o
  campo da marca; rebuild de `@gptmaker/contracts`.
- **Frontend**: `app/agents/agent-fields.tsx` (pré-seleção) e `admin/models/page.tsx` (ação e selo).
- **Testes**: integração em `model-catalog`, `agent-service`, `backoffice-models` e
  `openrouter-models`; componente no formulário de agente e na tela de Modelos.
- **Operação**: marcar o modelo no staging primeiro e conferir que o agente novo responde pelo
  motor interno (spec `internal-engine`) antes de marcar na produção. Desmarcar é o rollback.
