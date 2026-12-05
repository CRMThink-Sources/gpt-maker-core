# Proposal

## Why

No backoffice o operador só enxerga, por tenant, uma lista rasa de agentes (status, motor, link para o GPTMaker). Não há como ver como o agente do cliente está preenchido, nem quanto o motor próprio gasta por agente em relação ao que rende em créditos. Agente de motor interno (`gptmakerAgentId = null`) nem tem tela no GPTMaker. É o terceiro projeto da série (modelos → motor de execução → visão do agente) e fecha o ponto que o motor deixou para depois: a análise de custo e margem do `engine_usage`.

Design aprovado: `docs/superpowers/specs/2026-12-04-visao-agente-backoffice-design.md`.

## What Changes

- Nova página de **somente leitura** `/admin/tenants/[id]/agents/[agentId]`, aberta pela lista de agentes do tenant, com três abas: Configuração, Conteúdo treinado e Uso e custo.
- Novo endpoint com a ficha e o conteúdo treinado do agente (comportamento, perfil, horário, settings, treinamentos, intenções e funções). Cada abertura é **registrada na auditoria** (`agent.view`); se o registro falhar, o conteúdo não é entregue.
- Novo endpoint de uso por período: respostas, tokens, custo estimado, créditos debitados e margem, separando conversa real de teste. Agente do GPTMaker mostra "sem medição".
- A tela de Auditoria exibe a nova ação com rótulo legível.
- Fora do escopo: qualquer ação sobre o agente, texto das conversas (LGPD pendente), tela global de agentes com ranking entre tenants.
- Sem migration.

## Capabilities

### New Capabilities
- `agent-admin-view`: consulta, somente leitura e auditada, do agente de um tenant no backoffice (configuração, conteúdo treinado, uso, custo e margem).

### Modified Capabilities

## Impact

- Backend: módulo `backoffice` (controller e service novos, auditoria explícita), leitura de `agent`, `training`, `agent_intention`, funções, `engine_usage` e `credit_ledger`; sem tocar em escrita.
- `packages/contracts` (`admin.ts`): schemas e tipos novos (rebuild obrigatório).
- Frontend `/admin`: página nova, link na lista de agentes do tenant, rótulo na tela de Auditoria.
- Docs: seção do runbook sobre o acesso ao conteúdo de clientes e sua auditoria.
