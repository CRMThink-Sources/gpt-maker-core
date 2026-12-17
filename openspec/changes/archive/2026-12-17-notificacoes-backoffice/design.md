# Design

## Context

Motivação em `proposal.md`; requisitos em `specs/backoffice-broadcast-notifications/spec.md`. Design de produto completo em `docs/superpowers/specs/2026-12-03-notificacoes-backoffice-design.md`.

Estado atual relevante:

- `NotificationService` (`modules/notifications`) grava um `notification_log` por (tenant, tipo, `dedupe_key`), com índice único. Um cron de 30 s (`dispatchPending`) pega 50 linhas `PENDING` por `next_attempt_at`, resolve destinatários (escolhidos ativos; senão administradores e dono do token) e envia `im.notify.system.add`, com retentativa e `sent_to`.
- `notification_type` é enum do Postgres (`CREDIT_80`, `CREDIT_ZERO`, `PAYMENT_FAILED`, `PERIOD_ENDING`, `MODEL_DOWNGRADED`, `TEST`).
- `TenantsAdminService.list` já agrega saldo (`tenant_balance`), assinatura (`subscription_state`), agentes (`agent`) e última mensagem (`message_log`). O trial só aparece como linha em `subscription_state` após `subscription.trial_started` da plataforma.
- O backoffice usa `@AdminAuth()` (qualquer operador) e `@AdminAuth('ADMIN')`, e `AuditService.record`. Módulos só se importam por `index.ts` (depcruise).

## Goals / Non-Goals

**Goals:** campanha como peça reutilizável sobre a fila existente; auditoria exata de quem recebeu; sem atrasar avisos urgentes.

**Non-Goals:** agendamento, recorrência, disparo por evento, outros canais, modelos salvos, reenvio de linha, cancelar campanha.

## Decisions

**1. Campanha + reaproveitar `notification_log` (abordagem A).** Nova tabela `broadcast` e `notification_log.broadcast_id` (FK nula, índice); tipo `BROADCAST` no enum. `dedupe_key` = id da campanha, então o índice único existente impede duplicar por portal. Alternativas: sistema de disparo próprio (duplica entrega e retentativa) e linhas soltas sem campanha (perde filtro, operador e totais).

**2. Texto resolvido na criação.** O texto do idioma do portal (queda para pt-BR) e o prefixo são gravados em `notification_log.message`; o despachante não precisa conhecer campanhas para enviar. Alternativa: resolver no envio, o que exigiria o despachante ler `broadcast`.

**3. Prioridade no despachante.** `dispatchPending` ordena `BROADCAST` depois dos demais tipos e limita campanhas a uma cota do lote (ex.: 25 de 50), preenchendo com urgentes primeiro. É a única mudança no despachante. Alternativas: fila separada (duplica) ou `next_attempt_at` escalonado (não garante prioridade se o lote atrasar).

**4. O servidor envia para a lista confirmada pela tela.** `tenantIds` é a fonte do envio; o filtro é gravado como `audience_filter` (ponto de partida, só para registro). A lista real é o conjunto de linhas de `notification_log` da campanha. Alternativa: reavaliar o filtro no servidor, o que impediria o ajuste manual da lista.

**5. Consulta de público no backoffice.** `BroadcastAudienceService` em `modules/backoffice` reutiliza as mesmas fontes de `TenantsAdminService.list` (saldo = soma de `tenant_balance`; última mensagem = máximo de `message_log.created_at`; agente ativo = `agent.status = 'ACTIVE'`). Pré-visualização e criação compartilham a validação dos `tenantIds`. O enfileiramento fica em `NotificationService.enqueueBroadcast`, numa transação (campanha + linhas), exportado pelo `index.ts` do módulo `notifications`.

**6. Idempotência.** `broadcast.idempotency_key` único; se a chave já existe, devolve a campanha existente sem enfileirar. Gerada pela tela por tentativa de envio. Não há bloqueio por texto repetido.

**7. Endpoints (`admin/notifications`).** `POST audience/preview` e `GET broadcasts`, `GET broadcasts/:id` para qualquer operador; `POST broadcasts` só ADMIN, auditado. Limites: 1000 caracteres por idioma e 500 portais por campanha.

**8. Frontend.** Página `/admin/notifications` com compor, público (filtro e busca manual com caixas de seleção), resumo com confirmação e histórico; botão desativado para quem não é ADMIN. Cliente em `lib/`, tipos de `@gptmaker/contracts`.

**9. Auditoria reparável.** A auditoria `broadcast.sent` é gravada depois do commit da campanha. Se ela falhar, o reenvio com a mesma chave (atalho de idempotência) confere se o registro existe e o grava, em nome de quem criou a campanha; assim todo disparo fica auditado sem acoplar a auditoria à transação da fila.

**10. Pré-visualização fora da auditoria genérica.** O interceptor que audita toda escrita do backoffice ignora `POST /admin/notifications/audience/preview` (lista explícita `READ_ONLY_POSTS`): é uma consulta que só usa POST por causa do tamanho do filtro.

**11. Idioma na lista de portais.** `AdminTenantRow` ganhou `locale` (aditivo) para a seleção manual mostrar o idioma real e o resumo por idioma da confirmação ser exato. O histórico rotula o filtro como "Filtro inicial", pois o operador pode ter ajustado a lista depois de aplicá-lo.

## Risks / Trade-offs

- [Campanha grande demora a sair] → cota por lote e aviso na tela; histórico mostra `PENDING`.
- [Filtro "trial não ativado" pega quem ativou e o evento atrasou] → opção "instalado há pelo menos N dias" (padrão 1) e a pré-visualização mostra data de instalação e assinatura por portal.
- [Portal inalcançável] → `FAILED` com motivo; sem reenvio na v1, o operador cria nova campanha manual com esses portais.
- [Cota de campanhas atrasa urgentes se mal implementada] → teste de integração com muitas linhas `BROADCAST` e uma urgente.
- [`audience_filter` diverge de quem recebeu] → documentado como ponto de partida; a auditoria usa as linhas de `notification_log`.

## Migration Plan

Uma migration gerada por `db:generate` (valor novo no enum, tabela `broadcast`, coluna e índice em `notification_log`), aditiva: sem alteração de dados existentes e sem reescrita de tabela. Rollback: parar de usar o endpoint; a coluna nula e a tabela vazia não afetam o resto. Valor de enum não é removido.
