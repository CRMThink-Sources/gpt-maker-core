# Proposal

## Why

Hoje o time da CRMThink só consegue falar com os portais por campanhas manuais do backoffice, e o único aviso de vencimento (`PERIOD_ENDING`) tem texto e prazos fixos no código, vale só para assinaturas `manual` e depende do evento da plataforma. Portais que instalam o ThinkZap e nunca ativam o trial ficam parados sem nenhum lembrete, e portais com assinatura Stripe não são avisados do vencimento. Precisamos de avisos automáticos cujo texto e prazos o time ajuste sem deploy.

## What Changes

- Nova tabela de **regras de notificação automática** globais, editadas no backoffice: tipo (`TRIAL_ACTIVATION`, `INVOICE_DUE`), ordem do aviso, quantidade de dias, textos em pt-BR (obrigatório), en e es, e flag ativa/inativa.
- Nova tabela de **exceções por portal**: o operador desativa uma regra em um portal específico (sem afetar os demais).
- **Aviso de ativação do trial**: portal instalado (`ACTIVE`) sem linha em `subscription_state` há N dias recebe o lembrete; cada regra de ativação dispara uma vez por portal.
- **Aviso de vencimento da fatura**: N dias antes de `subscription_state.period_end` (1º e 2º aviso, a critério do time, quantidade de regras livre), para assinaturas `manual` e Stripe, calculado no ThinkFlow por um job diário no worker.
- O aviso de vencimento deixa de depender do evento `subscription.period_ending` da plataforma: o tratamento de `subscription.period_ending` em `SubscriptionEventsService` deixa de enfileirar o `PERIOD_ENDING` fixo.
- Textos aceitam marcadores (`{{dias}}`, `{{data}}`, `{{portal}}`) preenchidos na hora do envio, no idioma do portal com queda para pt-BR.
- Envio reaproveita o `NotificationService` (fila `notification_log`, destinatários, retentativa e deduplicação).
- Backoffice ganha tela para listar/editar regras e para ligar/desligar regras por portal.

## Capabilities

### New Capabilities
- `automatic-notifications`: regras configuráveis de avisos automáticos (ativação do trial e vencimento da fatura), exceções por portal, disparo agendado e deduplicação.

### Modified Capabilities
- `notification-i18n`: o aviso de vencimento passa a vir das regras configuráveis (texto por idioma editável), não mais de `periodEnding` fixo.

## Impact

- Schema: novas tabelas (`notification_rule`, `notification_rule_tenant_override`) e novo(s) valor(es) do enum `notification_type` (migration nova via `db:generate`).
- Backend: `notifications` (avaliador de regras e job), `payments` (`subscription-events.service.ts` deixa de emitir `PERIOD_ENDING`), `backoffice` (controller/service de regras e exceções, com auditoria).
- Contracts: schemas zod das regras e das exceções.
- Frontend `/admin`: tela de regras e chave por portal.
- Sem mudança no `/app` nem em cobrança/ledger.
