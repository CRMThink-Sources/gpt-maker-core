# Tasks

## 1. Contratos e schema

- [x] 1.1 Criar em `packages/contracts` os schemas zod das regras (tipo, dias, `messages` pt-BR/en/es, `enabled`), da exceção por portal e da lista com estado efetivo, com validação de marcadores (`{{dias}}`, `{{data}}`, `{{portal}}`; só `{{portal}}` em `TRIAL_ACTIVATION`) e testes; `npm run build -w @gptmaker/contracts` e `npm test` em `packages/contracts` passam.
- [x] 1.2 Em `backend/src/shared/database/schema/notifications.ts`, adicionar `TRIAL_ACTIVATION` e `INVOICE_DUE` ao enum e as tabelas `notification_rule` (único `(type, days)`) e `notification_rule_tenant_override` (PK `(tenant_id, rule_id)`); gerar a migration com `npm run db:generate -w backend`, incluir o seed das regras de vencimento de 3 e 1 dia com os textos atuais de `periodEnding`, e conferir com `git status backend/drizzle` que só há a migration esperada (rodar `guardiao-migracoes`).

## 2. Avaliador e envio

- [x] 2.1 Implementar `NotificationRuleRepository` e a renderização do texto (idioma do portal com queda para pt-BR, marcadores, data no idioma, `{{dias}}` pelos dias que faltam de fato) em `modules/notifications`, com testes unitários cobrindo en/es/queda, marcadores e data.
- [x] 2.2 Implementar a seleção de elegíveis de `TRIAL_ACTIVATION` (portal `ACTIVE`, sem `subscription_state`, instalado há `days`, sem override) e de `INVOICE_DUE` (`active`/`trialing`, sem `cancel_at`, `period_end` dentro do prazo, manual e Stripe, sem override) e verificar com teste de integração (`test/integration`) todos os cenários da spec `automatic-notifications`, inclusive portal que ativa o trial antes do prazo e assinatura com cancelamento agendado.
- [x] 2.3 Criar o `AutomaticNotificationsJob` no worker (`@Cron` de hora em hora com `DistributedLock`) que chama `NotificationService.notify` com `dedupeKey` `rule:<id>` (trial) e `rule:<id>:<period_end>` (vencimento), e verificar em teste de integração que rodar duas vezes, ou dois jobs ao mesmo tempo, não duplica o aviso e que a renovação do período volta a avisar.
- [x] 2.4 Em `payments/subscription-events.service.ts`, parar de enfileirar `PERIOD_ENDING` em `subscription.period_ending` (o evento continua sendo aceito e processado) e remover `periodEnding` de `notifications/messages.ts` e seus testes; `npm test` e `npm run depcruise` passam.

## 3. Backoffice (API)

- [x] 3.1 Criar `NotificationRulesAdminController`/`Service` em `modules/backoffice` com CRUD de regras em `/admin/notification-rules` (recusa dias repetidos no tipo e texto sem pt-BR) e contagem de portais alcançados na prévia, com auditoria por id (sem texto) e testes de integração para criar, editar, ativar/desativar, excluir e duplicidade.
- [x] 3.2 Criar `GET /admin/tenants/:id/notification-rules` (estado efetivo: ativa, desativada globalmente ou neste portal) e `PUT .../:ruleId` para ligar/desligar a regra no portal, auditado, e verificar com teste de integração que desligar num portal não afeta os demais e que reativar volta a torná-lo elegível.

## 4. Backoffice (frontend)

- [x] 4.1 Criar a tela de regras no `/admin` (lista, criar/editar com dias, textos pt-BR/en/es, ativo, pré-visualização e contagem de portais) com cliente em `lib/` e testes de componente (Testing Library) para validação de marcador e dias repetidos; `npm test` em `frontend/` passa e o `revisor-frontend` não aponta pendências.
- [x] 4.2 Adicionar na ficha do portal a lista de regras com chave de liga/desliga por portal e teste de componente do estado efetivo e da troca.

## 5. Documentação e fechamento

- [x] 5.1 Atualizar `CLAUDE.md` (módulo `notifications` e `backoffice`) e `docs/runbook.md` (como cadastrar regras, desligar por portal, o que fazer se um aviso não saiu) e verificar que os comandos citados existem.
- [x] 5.2 Rodar o roteiro do CI (`build` de contracts, `format:check`, `lint`, `typecheck`, `depcruise`, `npm test`, `test:integration -w backend`, `npm run build`) e as revisões `revisor-codigo`, `auditor-multitenant` e `especialista-openspec`; tudo verde antes do PR.

> Nota (2026-12-17): tarefas 5.2 marcadas com a confirmação do responsável de que a change foi aplicada e testada.
