# Design

## Context

Ver `proposal.md` (Por quê). Estado de hoje que molda a solução:

- `HumanHandoff.start` (módulo `channel`) é o ponto central de transferência, mas `NoCreditHandler` e `DeliveryFailureHandler` transferem sem passar por ele. O tipo `HandoffReason` já existe em `channel/handoff-note.types.ts` (`INTENTION`, `LIMIT`, `INACTIVITY`, `OUT_OF_HOURS`, `CRM_OUTBOUND`, `NO_CREDIT`, `FAILURE`).
- `message_log` guarda as mensagens de entrada e o status (`RESPONDED`), nos dois motores.
- `engine_tool_call` e o rastro já gravam sem esperar e só logam falha: é o molde da gravação do evento.
- O horário de atendimento do agente (`business_hours`) traz o fuso; não há fuso por agente fora dele.

## Goals / Non-Goals

**Goals:**
- Mostrar por agente, por período (7/30/90 dias), conversas, sem transferência, transferidas, mensagens respondidas, motivos e mapa de calor.
- Funcionar nos dois motores.
- Gravar o evento de transferência sem alterar a transferência.

**Non-Goals:**
- "Resolvida sozinha", assuntos das conversas e nota de satisfação (etapa 2).
- Totais por dia consolidados por job (opção B).
- Reconstruir transferências anteriores ao deploy.

## Decisions

**D1. Calcular na hora a partir de `handoff_event` (opção A).** Menos peças: o período é só um filtro. Custo: a consulta pesa mais com o volume. Alternativas: B (totais por dia por job: abertura rápida e histórico além da retenção, mas job, reprocessamento e dia corrente defasado; evolução natural da A) e C (só dados existentes: não dá "quantas transferiu" nem motivo; inviável).

**D2. Tabela `handoff_event`** com `id`, `tenant_id`, `agent_id`, `dialog_id`, `reason`, `ref`, `created_at`; índice `(tenant_id, agent_id, created_at)` e índice único `(tenant_id, dialog_id, ref)` para a idempotência. Sem texto de conversa nem dado pessoal. Migration nova por `db:generate`.

**D3. Motivos = `HandoffReason` existente**, com rótulos em português na tela (`INTENTION` = o agente pediu a transferência). Não se criam motivos próprios.

**D4. `HandoffEvents` no `channel`**, chamado por `HumanHandoff.start` (que passa a exigir `reason`) e também por `NoCreditHandler` e `DeliveryFailureHandler`. Idempotente por `(tenant, diálogo, ref)` (`ref` = id da nota de transferência, `note.id`; `msg:<messageId>` em `NoCreditHandler` e `DeliveryFailureHandler`, o mesmo usado em `noteFor`), com `onConflictDoNothing`. Só grava transferência concluída: `start` que devolve `skipped` (agente desconhecido) e falha transitória (lançada) não geram evento, e `transfer-failed` dos handlers também não. Recusa definitiva do Bitrix24 (por exemplo, diálogo que já está com operador), tolerada por `HumanHandoff` e pelos handlers, conta como transferência concluída e grava o evento. `start` também grava `started` quando o diálogo não tem chat da Linha Aberta. O `record` é aguardado, mas nunca lança: erro do banco vira só log. Um diálogo transferido duas vezes gera dois eventos.

**D5. Consulta no módulo novo `results`** (`index.ts` como API pública), rota `GET app/agents/:agentId/resultados?days=`, `AppAuth('manage')`, sempre por `tenantId` da sessão; agente de outro tenant, `agentId` inválido ou inexistente responde 404; `days` fora de 7/30/90 responde 400; sem `days`, vale 30; agente removido (`DELETED`) responde 404. Fontes: conversas = diálogos distintos com mensagem de entrada atendida no período (status fora de `SKIPPED_INACTIVE`, `SKIPPED_HUMAN` e `SKIPPED_OUT_OF_HOURS`) mais os diálogos com `handoff_event` no período (a união mantém, por exemplo, o fora do horário que foi transferido); transferidas = diálogos distintos com `handoff_event` no período; sem transferência = conversas − transferidas, nunca negativo; mensagens respondidas = `message_log` `RESPONDED`; motivos = todos os eventos do período; mapa de calor = todas as mensagens de entrada, de qualquer status (movimento dos clientes), por dia da semana (0 = domingo) × hora. Agregação em SQL, sem carregar linhas. A resposta traz também `timezone` e `trackingSince` (data do primeiro evento do agente, ou `null`).

**D6. Fuso:** o do horário de atendimento do agente; sem ele, `America/Sao_Paulo`.

**D7. Frontend:** aba `resultados` no layout do agente fora do bloco `engine === 'internal'`; cartões, barras e mapa de calor em Tailwind (níveis 0–4), seletor como grupo de botões com `aria-pressed`; estados carregando, vazio ("ainda sem conversas no período") e erro; textos em pt-BR/en/es; nenhum texto "resolvida".

## Risks / Trade-offs

- Consulta na hora pesa com volume: índice composto e agregação em SQL; se ficar lenta, evoluir para a opção B.
- Evento só existe desde o deploy: aviso com `trackingSince`.
- Conversa que começou antes do período conta nele se teve mensagem de entrada no período (decisão registrada).
- Falha do banco na gravação perde o evento: aceito para não afetar a transferência (o `record` não lança); sem alerta nesta etapa além do log.

## Migration Plan

Migration aditiva (tabela nova, sem alterar existentes), aplicada no start da API. Rollback: reverter o deploy; a tabela fica sem uso e pode ser removida por migration posterior.

## Open Questions

- Resolvida: `message_log` não tem job de retenção, então os 90 dias estão cobertos por inteiro. Qualquer retenção futura de `message_log` MUST manter pelo menos 90 dias, ou o painel subconta.
