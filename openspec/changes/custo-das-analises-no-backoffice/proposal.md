## Why

A análise por IA de uma resposta (change `analise-da-resposta-com-ia`) usa o OpenRouter e cobra créditos do pacote, mas o custo real dela só fica gravado em `response_analysis` e não aparece em lugar nenhum do backoffice. A aba de uso do agente (`engine_usage` + `credit_ledger` de respostas) não a enxerga, então o operador não sabe quanto cada análise custa, nem se os 5 créditos de hoje (um palpite) cobrem o custo. Sem esse número não há como ajustar o preço nem notar um portal que abusa.

## What Changes

- A resposta de `GET /admin/tenants/:id/agents/:agentId/usage` ganha o bloco `analyses`: por dia e no total do período, quantidade de análises, quantas foram parciais ou cortadas, tokens, custo em dólar e em reais (o informado pelo OpenRouter), créditos efetivamente debitados e seu valor em reais, margem e custo médio por análise.
- O custo vem de `response_analysis.reported_cost_usd`; análise sem custo informado é contada à parte (`withoutCost`) e a tela avisa que o total é parcial, sem inventar estimativa.
- Os créditos vêm do razão (`credit_ledger`, `ref_type = 'response_analysis'`), não de `credits_charged`, para refletir o que foi de fato debitado.
- A aba **Uso** do agente no backoffice mostra uma seção "Análises de resposta" abaixo das respostas, com os mesmos câmbio e valor do crédito vigentes e o aviso de estimativa.
- A margem das respostas **não muda**: as análises têm margem própria e não entram nos totais de `totals`.
- Somente leitura e sem auditoria nova, como o uso atual (só números, nenhum texto de conversa).

Fora do escopo: visão agregada por portal ou da plataforma inteira, alerta de custo, e alterar o preço da análise.

## Capabilities

### New Capabilities
<!-- nenhuma -->

### Modified Capabilities
- `agent-admin-view`: o requisito "Uso, custo e margem do agente" passa a incluir o custo e a margem das análises de resposta.

## Impact

- Backend: `AgentAdminService.usage` (duas consultas novas) e um construtor puro em `agent-usage.ts`; sem tabela nem migration nova.
- Contratos: `AdminAgentUsage.analyses` e tipos de apoio em `@gptmaker/contracts`.
- Frontend (backoffice, pt-BR fixo): seção nova em `usage-tab.tsx`.
