# Proposal

## Why

O cliente que paga pelo agente não tem hoje nenhuma tela que mostre o que ele fez: quantas conversas houve, quantas o agente passou a um atendente e em que horários ele é mais procurado. Sem isso o valor do que o cliente paga fica invisível (item 4 de `proximos-passos.json`). Hoje também não existe registro de transferências para humano, então "quantas transferiu" e "por quê" não podem ser calculados com os dados existentes.

## What Changes

- Nova aba **Resultados** no agente (`/app/agents/[id]/resultados`), nos **dois motores** (GPTMaker e interno), com seletor de período de 7, 30 e 90 dias (padrão 30).
- Quatro números: **conversas** (diálogos que o agente atendeu ou que foram transferidos; diálogo só com mensagens ignoradas por inatividade, humano ativo ou fora do horário não conta), **sem transferência** (quantidade e %), **transferidas** (quantidade e %) e **mensagens respondidas**. A tela diz "sem transferência" e nunca "resolvida": ainda não há critério nem material para afirmar resolução.
- Transferências por **motivo**, em barras, e **mapa de calor** de movimento por dia da semana × hora, no fuso do agente (fuso do horário de atendimento, se houver; senão `America/Sao_Paulo`).
- Nova tabela `handoff_event` (agente, diálogo, motivo, data; sem texto de conversa nem dado pessoal), gravada a cada transferência para humano por um `HandoffEvents` do módulo `channel`, chamado por `HumanHandoff.start` e também por `NoCreditHandler` e `DeliveryFailureHandler`, que transferem sem passar por `start`. Os motivos reaproveitam os `HandoffReason` já existentes (`INTENTION`, `LIMIT`, `INACTIVITY`, `OUT_OF_HOURS`, `CRM_OUTBOUND`, `NO_CREDIT`, `FAILURE`), com rótulos em português na tela. A gravação é idempotente pelo `(tenant, diálogo, ref)` (`ref` = id da nota de transferência) e tolerante a falha: o `record` é aguardado, mas nunca lança (erro só vira log), então não derruba a transferência.
- Nova rota `GET app/agents/:agentId/resultados?days=7|30|90` (`AppAuth('manage')`), com agregação em SQL calculada na hora.
- Aviso na tela de que os motivos só contam desde a ativação do recurso; o histórico anterior não é reconstruído.

## Capabilities

### New Capabilities

- `agent-results-panel`: evento de transferência (gravação idempotente e tolerante a falha), consulta agregada de resultados por agente e período, e a aba Resultados do portal (números, motivos, mapa de calor, filtro de período, vocabulário "sem transferência").

### Modified Capabilities

Nenhuma. O comportamento da transferência não muda; só passa a gerar o evento.

## Impact

- **Contratos** (`packages/contracts`): `agent-results.ts` com `HANDOFF_REASONS`, `resultsQuerySchema` e `AgentResultsView`.
- **Banco**: tabela `handoff_event` com índice `(tenant_id, agent_id, created_at)` (migration nova via `db:generate`; nunca editar as existentes).
- **Backend**: `HandoffEvents` em `channel` (injetado em `HumanHandoff`, `NoCreditHandler` e `DeliveryFailureHandler`; `reason` obrigatório em `HumanHandoff.start`, informado por todos os chamadores); módulo novo `results` (repository, service, controller, `index.ts`).
- **Frontend**: aba e página `resultados`, cliente em `lib/`, textos pt-BR/en/es, gráficos em Tailwind sem biblioteca nova.
- **Operação**: sem chave de ambiente nova. Consulta na hora pode pesar com volume alto; a evolução (totais por dia consolidados por job) fica para depois, se necessário.
- **Risco**: o evento só existe desde o deploy; períodos anteriores mostram transferidas subcontadas. Mitigado pelo aviso "motivos contados desde <data>" (`trackingSince`).
