# Design

## Context

- O agente de motor interno só age quando chega uma mensagem do cliente: webhook → `InboundBatcher` → fila → `InboundConsumer` → motor → `ReplyPublisher`. Não existe nada que "acorde" um diálogo por tempo.
- `dialog_state` (PK `tenantId + dialogId`) já guarda `humanActive` e `sessionStartedAt`. A coluna `last_message_at` existe no schema, mas nenhum código a grava e ela não distingue quem falou por último; não serve de base.
- Horário de funcionamento por agente já existe (`agent.business_hours`, `isWithinBusinessHours` em `@gptmaker/contracts`), e a transferência (`HumanHandoff.start`) e o envio ao diálogo (`imbot.v2.Chat.Message.send`, como no `OutOfHoursHandler`) também.
- O worker já roda jobs periódicos com `@Cron` + `DistributedLock` (ex.: `AutomaticNotificationsJob`).
- O `botId` do agente fica na tabela de bots do agente (`schema/agents.ts`, `agent_bot_tenant_bot_uq`), e o histórico do motor é `ConversationHistoryRepository.append`.

## Goals / Non-Goals

**Goals:**
- Degraus de inatividade por agente interno (mensagem ou transferência), com precisão de cerca de 1 minuto.
- Estado durável: reiniciar a API ou o worker não perde nem repete degrau.
- Nenhum envio duplicado ao cliente e nenhum degrau disparado depois de o cliente voltar (salvo a janela descrita nos riscos).

**Non-Goals:**
- Agente com espelho no GPTMaker; encerrar o diálogo no Bitrix; outras ações; prazos em segundos; texto por idioma; métricas e relatório de inatividade.

## Decisions

**D1. Varredura periódica no worker, e não fila com atraso nem Redis.** Um job `@Cron` a cada minuto, com `DistributedLock` (`job:agent-inactivity`), lê candidatos no Postgres. A fila de atraso do RabbitMQ exigiria uma fila por prazo configurável (o `topology.ts` nomeia a fila pelo atraso) e cancelamento por diálogo; um conjunto ordenado no Redis criaria um segundo estado a manter igual ao do banco. A varredura tem o estado numa só fonte (Postgres) e "cancelar" é só zerar uma coluna. O custo é a precisão de cerca de 1 minuto, aceitável para prazos em minutos.

**D2. Estado em `dialog_state`.** Duas colunas novas: `last_agent_reply_at timestamptz` (instante da última resposta entregue ao cliente; nulo = sem contagem) e `inactivity_step smallint not null default 0` (quantos degraus já foram cumpridos na contagem atual). Índice parcial em `(last_agent_reply_at) WHERE last_agent_reply_at IS NOT NULL AND human_active = false` para a varredura ler só diálogos com contagem.

**D3. Quem grava o relógio.**
- `ReplyPublisher.publish`, depois do envio ao Bitrix, faz upsert de `last_agent_reply_at = now` e `inactivity_step = 0`. Resposta com `billable === false` (aviso do sistema, como o limite diário) não inicia contagem: o cliente não recebeu uma resposta do agente. O mesmo vale para o aviso de fora do horário e o de falta de crédito, que não passam por aqui.
- A entrada da mensagem do cliente (`BotEventsService`, na recepção do webhook, antes do `InboundBatcher`) zera: `last_agent_reply_at = null`, `inactivity_step = 0`. Zerar na recepção, e não no processamento, fecha a janela do debounce (o cliente digitou, mas o lote ainda não foi processado).
- Na reentrega de uma resposta já enviada (marca `channel:sent:*` presente) o relógio só é gravado se ainda não houver contagem (`onlyIfNone`): repetir não reabre degraus cumpridos nem desloca o relógio.
- A mensagem automática de inatividade não mexe em `last_agent_reply_at` (spec: os degraus seguintes continuam medidos da última resposta do agente).

**D4. Seleção e cálculo do degrau.** A varredura lê, em lotes de até 200 ordenados por `last_agent_reply_at`, diálogos com `human_active = false`, `last_agent_reply_at` entre `now − 24 h` e `now − menor prazo`, cujo agente use o motor interno (modelo com provedor `openrouter`; o agente que voltou do GPTMaker mantém o espelho parado, então `gptmaker_agent_id` não serve de critério), esteja ativo, tenha `inactivity_rules` não vazio e pertença a portal `ACTIVE`. Em código, para cada linha, calcula o **maior degrau com prazo vencido e índice maior que `inactivity_step`**; os anteriores não executados são considerados cumpridos (spec: só o de maior prazo vencido). O SQL também exige que o prazo do próximo degrau pendente (`rules[inactivity_step]`) já tenha vencido, para diálogos ainda não vencidos não ocuparem as páginas da varredura (lotes de 200, até 5 páginas por execução, com cursor `(last_agent_reply_at, tenant_id, dialog_id)`). O cálculo fino fica numa função pura em `channel/`, testável sem Nest nem banco.

**D5. Horário de funcionamento.** Fora do horário (`isWithinBusinessHours(agent.businessHours)` falso) o diálogo é pulado nesta varredura, sem alterar o estado; quando o horário volta ele segue elegível, até o teto de 24 h. O teto de 24 h é o limite do próprio candidato (D4), então diálogo antigo some da consulta sem trabalho extra.

**D6. Reivindicar antes de agir.** Para evitar dois envios e para não agir sobre uma contagem já zerada, o degrau é reivindicado por `UPDATE dialog_state SET inactivity_step = :n WHERE tenant_id, dialog_id, last_agent_reply_at = :visto AND inactivity_step < :n`; só quem afeta 1 linha prossegue. Se o cliente escreveu (contagem zerada) entre a leitura e a reivindicação, o `UPDATE` afeta 0 linhas e nada é enviado. Falha transitória na ação devolve `inactivity_step` ao valor anterior (mesma condição em `last_agent_reply_at`) para a próxima varredura tentar de novo; recusa definitiva é registrada e o degrau permanece cumprido. Na transferência, como `HumanHandoff.start` marca o diálogo como humano antes de chamar o Bitrix24, a falha transitória também desfaz esse estado (`HumanHandoff.stop`) antes de devolver o degrau; sem isso o diálogo sairia da varredura e nunca seria retentado.

**D7. Ação de mensagem.** Serviço no `channel` envia com `imbot.v2.Chat.Message.send` usando o `botId` do agente e, em seguida, grava o texto no histórico por `ConversationHistoryRepository.append` (papel `ASSISTANT`, sem tokens). Uma marca no Redis (`channel:inactivity-sent:<tenant>:<dialog>:<replyAtEpoch>:<n>`, validade de 24 h, gravada logo depois do envio, como em `sentMarkerKey`) impede reenviar se uma falha posterior (a gravação do histórico) levar à retentativa; a retentativa só repete o passo que faltou. Agente sem `botId` registrado não recebe a mensagem: o caso é registrado e o degrau fica cumprido. A gravação no histórico passa por `ConversationHistoryService.appendAssistantNotice` (exportado pelo `EngineModule`). Não passa por `usage.response` nem por `EngineLimits`, logo sem débito e sem contar no limite diário.

**D8. Ação de transferência.** `HumanHandoff.start({ tenantId, agentId, dialogId })`, sem `userId`/`lineId` (operador livre da linha, como na transferência fora do horário). `start` já é idempotente e marca `humanActive`, o que tira o diálogo das próximas varreduras. Recusa definitiva já é tolerada dentro do `HumanHandoff`.

**D9. Configuração.** `agent.inactivity_rules jsonb` (nulo = sem degraus), tipado por `InactivityRules` em `packages/contracts` com as regras da spec (até 3 degraus, 1–1.440 min, estritamente crescentes, transferência única e por último, texto de 1–1.000 caracteres). O `AgentService` valida pelo mesmo schema zod, recusa com `DomainError` quando o agente tem `gptmaker_agent_id` e devolve o campo em `AgentView`. Agente de outro portal responde 404, como no resto do módulo.

**D10. Contexto e observabilidade.** O job roda em `runWithContext` com `traceId` novo e `enrichContext` por diálogo; log por degrau executado (ids e número do degrau, nunca o texto) e métrica de contador `agent_inactivity_steps_total{action,outcome}` em `shared/metrics`.

## Risks / Trade-offs

- **Cliente escreve no instante da ação.** Entre a reivindicação (D6) e o envio há uma janela de milissegundos a poucos segundos em que a mensagem do cliente pode zerar a contagem sem impedir o envio. Aceito: o efeito é uma mensagem "ainda está por aí?" logo depois de o cliente falar; zerar na recepção do webhook (D3) já elimina o caso comum.
- **Resposta que chega depois de o cliente voltar.** O motor pode terminar uma resposta depois de o cliente já ter escrito de novo; a resposta reinicia a contagem (D3), e a mensagem do cliente seguinte (já no lote) zera de novo ao ser recebida. Sem mensagem nova do cliente, a contagem simplesmente conta a partir dessa resposta, que é o comportamento esperado.
- **Atraso de até ~1 minuto** além do prazo configurado, e mais se o worker estiver parado (o degrau sai quando voltar, dentro do teto de 24 h).
- **Escala.** A consulta usa o índice parcial e lote de 200 por execução; muitos diálogos vencidos ao mesmo tempo (ex.: o horário volta às 09:00) são drenados em execuções seguintes, sem perder degrau. Se o backlog crescer, aumentar o lote ou paralelizar por portal.
- **Migration em `dialog_state`.** Só colunas novas, uma com padrão constante (`inactivity_step`); sem reescrita pesada da tabela.
- **Dois degraus de mensagem seguidos** podem parecer insistência ao cliente; a decisão de quantos usar é de quem configura (limite de 3 e prazos crescentes já contêm o efeito).
