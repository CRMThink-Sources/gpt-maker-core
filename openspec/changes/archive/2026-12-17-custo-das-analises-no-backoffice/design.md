## Context

`AgentAdminService.usage` já calcula, para agente de motor interno, respostas por dia (`engine_usage`) e créditos debitados por respostas (`credit_ledger`, `ref_type = 'message'`), e `buildAgentUsage` (`agent-usage.ts`) monta dias, totais, custo em reais e margem com o câmbio e o valor do crédito vigentes. A análise de resposta grava em `response_analysis` o modelo, os tokens, o custo informado pelo OpenRouter (`reported_cost_usd`, pode ser nulo), `credits_charged`, `partial` e `truncated`, e debita o razão com `ref_type = 'response_analysis'`.

## Decisions

**D1. Mesmo endpoint, bloco novo.** `analyses` vai dentro de `AdminAgentUsage`, no mesmo período e nas mesmas taxas. Evita rota, auditoria e aba novas. Para agente que não mede uso (GPTMaker), vem zerado e a tela já avisa `measured: false`.

**D2. Custo só do que foi informado.** Soma `reported_cost_usd` das análises do período. Análise com custo nulo conta em `withoutCost` e fica fora da soma; a tela mostra "N sem custo informado: total parcial". Não se estima por tokens porque o modelo da análise não está no catálogo com preço. Custo médio = custo ÷ análises com custo.

**D3. Créditos do razão.** `-sum(amount)` de `DEBIT` com `ref_type = 'response_analysis'` no período, por agente (o débito já grava `agent_id`). `credits_charged` da tabela é a intenção; o razão é o fato. Uma análise gravada e ainda não debitada (janela de falha) não rende crédito, o que é o correto.

**D4. Margem própria.** `marginBrl = créditos × valor do crédito − custo em reais`, só das análises, em `analyses.totals`. `totals` das respostas não é tocado: a spec do uso diz que a margem das respostas é de conversa real, e misturar esconderia o efeito do preço da análise.

**D5. Dia e fuso.** Mesma janela `[from 00:00, to+1 00:00)` em Brasília, agrupando por dia de `response_analysis.created_at` e do razão.

**D6. Pura e testável.** `buildAnalysisUsage` em `agent-usage.ts` recebe as linhas já somadas e as taxas, no mesmo estilo de `buildAgentUsage`; as consultas ficam no serviço.

## Risks / Trade-offs

- **Total parcial:** se o OpenRouter não devolver custo, a margem parece melhor do que é. Mitigação: `withoutCost` visível e aviso na tela.
- **Dia do custo × dia do débito:** análise e débito acontecem juntos; na virada de dia pode haver uma divergência de um dia entre as duas séries. Aceito (estimativa).
