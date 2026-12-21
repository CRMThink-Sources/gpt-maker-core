# Painel de Resultados do agente — etapa 1 (design)

## Intenção e porquê

O cliente que paga pelo agente não tem hoje nenhuma tela que mostre o que ele fez. O painel de Resultados
mostra, por agente, quantas conversas houve, quantas foram transferidas para um atendente (e por quê) e em que
horários o agente é mais procurado. O objetivo é tornar visível o valor do que o cliente paga (item 4 de
`proximos-passos.json`).

## Objetivos

- Aba "Resultados" no agente (`/app/agents/[id]/resultados`), com filtro de 7, 30 e 90 dias.
- Quatro números: conversas, sem transferência (quantidade e %), transferidas (quantidade e %), mensagens
  respondidas.
- Transferências por motivo (barras).
- Mapa de calor de movimento por dia da semana × hora.
- Funciona nos dois motores (GPTMaker e interno).

## Fora do escopo (decidido na conversa)

- "Resolvida sozinha": ainda não há critério definido nem material para levantá-lo. A tela diz
  **"sem transferência"** e nunca "resolvida".
- Assuntos das conversas e nota de satisfação (item 5): etapa 2.
- Totais guardados por dia e job de consolidação (opção B): só se a consulta na hora ficar lenta.
- Histórico de transferências anteriores ao deploy: não existe e não será reconstruído.

## Anti-objetivos

- Não afirmar no painel nada que o dado não prove (ex.: "resolvidas", "satisfeitos").
- Não alterar o comportamento da transferência: gravar o evento nunca pode atrasar nem derrubar a transferência.

## Abordagens consideradas

- **A. Calcular na hora a partir de uma tabela de eventos de transferência (escolhida).** Menos peças, o período é
  só um filtro; custo: a consulta pesa mais com o volume.
- B. Totais por dia consolidados por job: abertura sempre rápida e histórico além da retenção, mas job,
  reprocessamento e dia corrente defasado; é mais do que a etapa 1 precisa. Evolução natural da A.
- C. Só dados existentes: não dá "quantas transferiu" nem motivo. Inviável.

Layout: o usuário escolheu o **painel clássico** (mockup A): quatro números no topo, motivos em barras ao lado do
mapa de calor, seletor de período acima.

## Design

### Evento de transferência

- Tabela `handoff_event`: `id`, `tenant_id`, `agent_id`, `dialog_id`, `reason`, `created_at`. Índice
  `(tenant_id, agent_id, created_at)`. Sem texto de conversa nem dado pessoal.
- Motivos: os valores de `HandoffReason` que o código já tem (`INTENTION` = o agente pediu a transferência,
  `LIMIT`, `INACTIVITY`, `OUT_OF_HOURS`, `CRM_OUTBOUND`, `NO_CREDIT`, `FAILURE`), com rótulos em português na
  tela. Ajuste feito ao planejar: `NoCreditHandler` e `DeliveryFailureHandler` transferem sem passar por
  `HumanHandoff.start`, então a gravação fica num `HandoffEvents` chamado também por eles, idempotente pelo id
  da transferência.
- `HumanHandoff.start` passa a receber `reason` (obrigatório) e grava o evento. Os chamadores atuais
  (`bot-events.service`, `inactivity.service`, `inbound.consumer`, `out-of-hours.handler`, `no-credit.handler`,
  `delivery-failure.handler`) informam o motivo. A gravação é feita sem esperar e falha só gera log (mesmo
  padrão de `engine_tool_call`). Um diálogo transferido duas vezes gera dois eventos.
- Migration nova gerada por `db:generate` (nunca editar as existentes).

### Consulta (backend)

- Módulo novo `results` (ou dentro de `agents`, decisão do plano), com `index.ts` como API pública.
- Rota `GET app/agents/:agentId/resultados?days=7|30|90`, `AppAuth('manage')`, filtrada pelo `tenantId` da sessão;
  agente de outro tenant responde 404.
- Resposta (tipos em `@gptmaker/contracts`): `{ days, conversations, withoutHandoff, handedOff, repliedMessages,
  handoffsByReason[], heatmap[weekday][hour] }`.
- Fontes: conversas = diálogos distintos com mensagem de entrada no período em `message_log`; transferidas =
  diálogos distintos com `handoff_event` no período; sem transferência = conversas − transferidas (nunca
  negativo); mensagens respondidas = `message_log` com status `RESPONDED`; heatmap = mensagens de entrada por
  dia da semana × hora.
- Hora e dia da semana no fuso do agente (fuso do horário de atendimento, se houver; senão `America/Sao_Paulo`).
- Agregação em SQL, sem carregar linhas na aplicação.

### Frontend

- Aba "Resultados" no layout do agente, página em `frontend/src/app/app/agents/[id]/resultados/`, cliente em
  `lib/`, textos nos idiomas já suportados pelo app. Estados de carregando, vazio ("ainda sem conversas no
  período") e erro. Aviso de que os motivos só contam desde a data de ativação do recurso.
- Testes de componente e da lógica de formatação (percentuais, vazio).

## Decisões minhas (para o usuário conferir)

- Nome "sem transferência" em vez de "resolvida".
- Lista de motivos acima, derivada dos pontos que hoje chamam `HumanHandoff.start`.
- Fuso do agente com queda para `America/Sao_Paulo`.
- Um diálogo conta como conversa do período se teve mensagem de entrada nele, mesmo que tenha começado antes.

## Deixado para quem for construir

- Nomes exatos de arquivos, índices extras se a consulta pedir, forma do gráfico de barras e do mapa de calor
  (componentes próprios em Tailwind, sem biblioteca nova, salvo se o projeto já tiver uma).
- Se o `message_log` não tiver retenção, os 90 dias estão cobertos; se tiver, confirmar o prazo.
- Fluxo do projeto: formalizar como change OpenSpec (`/opsx:propose`) antes de implementar.

## Ajustes pós-revisão

- **Conversas** = diálogos com mensagem de entrada atendida (status fora de `SKIPPED_INACTIVE`, `SKIPPED_HUMAN`, `SKIPPED_OUT_OF_HOURS`) ∪ diálogos com transferência no período. O **mapa de calor** conta todas as mensagens de entrada e a dica da célula fala em mensagens.
- O `record` do evento é aguardado, mas nunca lança; a unicidade é `(tenant_id, dialog_id, ref)`; recusa definitiva do Bitrix24 conta como transferência concluída.
- `message_log` não tem retenção: os 90 dias estão cobertos (retenção futura deve manter ≥ 90 dias).
