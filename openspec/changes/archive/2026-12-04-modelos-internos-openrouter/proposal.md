# Proposal

## Why

A CRMThink quer substituir o GPTMaker por um motor próprio de agentes, principalmente por **custo** e por **controle sobre o comportamento** do agente. O motor usará o OpenRouter como provedor de LLM. Antes de executar qualquer conversa, é preciso cadastrar quais modelos do OpenRouter ficam disponíveis, a que preço, e para quais portais, de forma controlada até o motor se consolidar. Este é o primeiro de três projetos (modelos → motor de execução → visão do agente no backoffice) e não altera nenhum agente existente.

Design aprovado: `docs/superpowers/specs/2026-12-04-modelos-openrouter-design.md`.

## What Changes

- Backoffice → Modelos: o cadastro ganha a escolha **GPTMaker** ou **Interno (OpenRouter)**. No interno, o operador escolhe numa lista do OpenRouter que mostra o preço por token (entrada e saída) e o tamanho de contexto.
- Sugestão de créditos por resposta com a conta aberta: `max(1, ceil((tokensIn × preçoIn + tokensOut × preçoOut) × câmbio × (1 + margem) ÷ valor do crédito))`. O valor final continua **fixo por resposta**, como hoje; quem cadastra aceita ou ajusta.
- Configuração de preços no backoffice: valor do crédito (padrão R$ 0,0788 = R$ 197 ÷ 2.500, plano mais barato), câmbio USD→BRL manual, margem e tokens médios de entrada e saída.
- Liberação por portal: modelo interno pode ser restrito a uma lista de tenants. Vale além da regra de plano (`plan_allowed_model`). Desligar a restrição abre o modelo para todos.
- Aviso de divergência quando o preço atual do OpenRouter difere do preço gravado no cadastro; o valor cadastrado nunca muda sozinho.
- **Guarda até o motor existir:** modelo interno fica fora de qualquer listagem do portal e não pode ser atribuído a agente (nem enviado ao GPTMaker como `prefferModel`). O projeto do motor remove essa guarda.
- Fora de escopo: executar o modelo, usar a chave do OpenRouter, cobrar por token, outros provedores, telas do portal.

## Capabilities

### New Capabilities
- `openrouter-models`: cadastro de modelos internos a partir do catálogo do OpenRouter, preço por token, sugestão de créditos, configuração de preços, liberação por portal, aviso de divergência de preço e guarda contra uso por agentes antes do motor.

### Modified Capabilities

Nenhuma. O catálogo de modelos existente (`ai_model`) não tem spec viva em `openspec/specs/`; o comportamento dos modelos do GPTMaker permanece inalterado.

## Impact

- Backend: `modules/models` (catálogo), `modules/backoffice` (`models-admin`), `modules/agents` (guarda de atribuição e sincronização), novo cliente do OpenRouter com cache em Redis e resiliência (cockatiel), schema `ai_model` + `ai_model_tenant_access` + configuração de preços, migration nova.
- Contracts: schemas zod novos em `@gptmaker/contracts`.
- Frontend: `/admin/models` (cadastro, listagem, configuração de preços, seletor de tenants).
- Dependência externa: `GET https://openrouter.ai/api/v1/models` (público, sem chave neste projeto).
- Sem impacto em billing, ledger ou agentes existentes.
