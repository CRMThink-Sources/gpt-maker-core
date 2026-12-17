# Design

## Context

- `NotificationService` (`modules/notifications`) já tem a fila `notification_log` com índice único `(tenant_id, type, dedupe_key)`, destinatários, retentativa e despacho a cada 30 s (`@Cron`, `DistributedLock`). `notify()` recebe `message` como texto pronto ou função do `locale`.
- O fim do período vem de `subscription_state.period_end` (projeção dos eventos da plataforma), com `status`, `modality` (`stripe`/`manual`) e `cancel_at`. Hoje só o evento `subscription.period_ending` (assinaturas `manual`) vira o aviso `PERIOD_ENDING`, com texto fixo em `notifications/messages.ts`.
- "Trial não ativado" = portal `ACTIVE` sem linha em `subscription_state`; o filtro de campanhas (`BroadcastAudienceService`) já usa essa regra com corte por `tenant.installed_at`.
- Jobs periódicos rodam no worker com `@Cron` e `DistributedLock`. Textos por idioma: `BroadcastMessages` (`pt-BR` obrigatório, `en`/`es` opcionais).
- Motivação: ver proposal.md.

## Goals / Non-Goals

**Goals:**
- Regras e textos editáveis sem deploy; exceção por portal; envio único e seguro contra concorrência.
- Reaproveitar toda a entrega do `NotificationService`.

**Non-Goals:**
- Outros tipos de aviso (créditos, pagamento falho) continuam fixos no código.
- Canais além do Bitrix (e-mail, WhatsApp).
- Edição de regras ou textos pelo cliente no `/app`.
- Horário de envio configurável (o job decide a janela).

## Decisions

**1. Tabelas `notification_rule` e `notification_rule_tenant_override`.**
`notification_rule(id, type, days, messages jsonb, enabled, created_by, timestamps)` com único `(type, days)`. `notification_rule_tenant_override(tenant_id, rule_id, enabled=false, created_by, created_at)` com PK `(tenant_id, rule_id)`; só existem linhas de desativação (reativar apaga a linha). Alternativa: coluna JSON de regras desativadas no `tenant`; descartada por não permitir FK nem consulta simples na avaliação.

**2. Novos valores do enum `notification_type`: `TRIAL_ACTIVATION` e `INVOICE_DUE`.**
Mantém o `notification_log` como fila e histórico. `PERIOD_ENDING` fica no enum por causa das linhas antigas, mas deixa de ser emitido.

**3. Avaliador no worker: `AutomaticNotificationsJob` (`@Cron` a cada hora, com `DistributedLock`).**
Para cada regra ativa, uma consulta SQL seleciona os portais elegíveis e chama `notify()` com `dedupeKey` determinística; o índice único dá a idempotência, então rodar de novo ou em dois workers não duplica.
- `TRIAL_ACTIVATION`: `tenant.status = 'ACTIVE'`, sem `subscription_state`, `installed_at <= now - days`. `dedupeKey = rule:<ruleId>`.
- `INVOICE_DUE`: `subscription_state.status in ('active','trialing')`, `cancel_at is null`, `period_end > now` e `period_end <= now + days` (`days >= 1`). `dedupeKey = rule:<ruleId>:<dia do period_end em São Paulo>`: renova o aviso a cada período e não reenvia se a projeção regravar o `period_end` com pequena variação no mesmo dia. Com mais de uma regra cobrindo o portal, só a de menor `days` sai (as de prazo maior ficam suprimidas), para os avisos não chegarem juntos.
- Ambos excluem portais com override desativado para a regra (`NOT EXISTS`) e tenants `UNINSTALLED`/suspensos.
Alternativa: calcular no consumer de eventos da plataforma; descartada porque a plataforma só avisa assinaturas `manual` e em prazos fixos.
Horário de mensagem: o job roda de hora em hora, mas o envio de fato sai no próximo despacho (até 30 s). Não há janela de silêncio nesta versão.

**4. Textos: marcadores `{{dias}}`, `{{data}}`, `{{portal}}`, renderizados no `notify()`.**
`message` é uma função do `locale`: escolhe `messages[locale] ?? messages['pt-BR']`, formata `{{data}}` com `Intl.DateTimeFormat` no idioma, `{{dias}}` pelos dias que faltam de fato, já com a unidade no idioma ("3 dias", "1 dia"; não o configurado, para o aviso tardio ficar correto) e `{{portal}}` pelo domínio. A validação (zod em `@gptmaker/contracts`) recusa marcador fora da lista. Em `TRIAL_ACTIVATION`, `{{data}}` e `{{dias}}` ficam vazios; a validação recusa esses marcadores nesse tipo.

**5. `PERIOD_ENDING` deixa de ser emitido.**
`subscription.period_ending` continua sendo aceito e marcado processado, sem enfileirar aviso, para não duplicar com `INVOICE_DUE`. A migration cria duas regras iniciais de vencimento (3 e 1 dia) com os textos hoje em `messages.periodEnding`, para a transição não deixar os portais sem aviso, e nenhuma regra de trial (o time cadastra).

**6. API do backoffice com auditoria.**
`/admin/notification-rules` (CRUD) e `/admin/tenants/:id/notification-rules` (lista com estado efetivo; `PUT .../:ruleId` liga/desliga no portal). Leitura para qualquer operador; criar, editar, excluir e ligar/desligar (global e por portal) só `ADMIN`, como o disparo de campanhas. Cada escrita grava auditoria só com ids, tipo, dias e estado (sem texto da mensagem). Schemas zod em `@gptmaker/contracts`.

**7. Tela no `/admin`.**
Lista de regras com edição de dias, textos por idioma, pré-visualização e ativo; na ficha do portal, a lista de regras com chave por portal.

## Risks / Trade-offs

- [Regra nova de prazo grande dispara para muitos portais de uma vez] → o envio passa pela fila com lotes e retentativa; mostrar na tela, ao salvar, a contagem de portais que seriam alcançados (mesma consulta do job, só leitura).
- [Regra nova de trial com prazo curto alcança de uma vez todos os portais antigos sem trial, e um portal com várias regras vencidas recebe os avisos juntos] → a contagem mostrada ao salvar deixa o time perceber o alcance; cada regra continua valendo uma única vez, sem lógica de supressão nesta versão.
- [Projeção `subscription_state` atrasada ou sem `period_end`] → portais sem `period_end` simplesmente não entram; a reconciliação de assinaturas já corrige a projeção.
- [Texto editável com erro de digitação] → validação de marcadores e pré-visualização; edição auditada.

## Migration Plan

1. Migration (via `db:generate`): enum, duas tabelas, regras iniciais de vencimento (3 e 1 dia, `enabled = true`).
2. Deploy: `PERIOD_ENDING` para de ser emitido e o job novo assume no mesmo release, sem janela sem aviso.
3. Rollback: desativar as regras pelo backoffice interrompe os avisos; reverter o release volta ao `PERIOD_ENDING` fixo (as linhas novas do `notification_log` não atrapalham).
