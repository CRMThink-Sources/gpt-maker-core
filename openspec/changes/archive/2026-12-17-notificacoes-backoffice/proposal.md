# Proposal

## Why

Há clientes que instalam o app e não ativam o trial, e hoje não existe forma de falar com eles pelo
próprio produto. O backoffice precisa de um mecanismo para o operador escrever uma notificação e
dispará-la para um grupo de portais (ou para um só). A necessidade imediata é recuperar quem
instalou e não ativou o trial; o mecanismo deve servir também para avisos futuros.

## What Changes

- Nova aba **Notificações** em `/admin`: compor a mensagem (pt-BR obrigatório; en e es opcionais),
  escolher o público, pré-visualizar o alcance, confirmar e disparar.
- Público por **filtro** combinável (trial não ativado, status da assinatura, saldo zerado, sem
  agente ativo, sem mensagens há N dias, idioma) ou por **seleção manual** de um ou vários portais
  (busca por domínio ou código); dá para filtrar e depois ajustar a lista.
- Nova entidade **campanha** (`broadcast`) com histórico: quem enviou, quando, filtro de partida,
  total, enviados, pendentes, falhas e estado por portal.
- O envio reaproveita a fila de avisos existente (`notification_log`, Bitrix `im.notify`), com o
  tipo novo `BROADCAST`. Portal sem tradução recebe em pt-BR.
- O despachante de avisos passa a dar prioridade aos avisos urgentes (créditos, pagamento) sobre as
  campanhas e a limitar as campanhas a parte de cada lote.
- Só operador ADMIN dispara (consulta e pré-visualização para todos); todo disparo é auditado;
  `idempotencyKey` impede duplicar a campanha por duplo clique.

Fora do escopo: agendamento, recorrência e disparo automático por evento, outros canais (e-mail,
WhatsApp, banner no app), modelos salvos, reenvio de linha com falha, cancelar campanha em envio.

## Capabilities

### New Capabilities

- `backoffice-broadcast-notifications`: campanhas de notificação disparadas pelo backoffice para um
  ou mais portais (público por filtro ou manual, texto por idioma, pré-visualização, histórico,
  auditoria, idempotência e prioridade na fila de avisos).

### Modified Capabilities

<!-- Nenhuma: notification-i18n já cobre as notificações do sistema; o texto das campanhas é
     escolhido pelo operador por idioma e tratado na nova capability. -->

## Impact

- **Banco**: migration nova (enum `notification_type` + `BROADCAST`, tabela `broadcast`, coluna
  `notification_log.broadcast_id`).
- **Backend**: `schema/notifications.ts`; `modules/notifications` (enfileirar campanha, ordenação
  e cota no `dispatchPending`); `modules/backoffice` (`BroadcastAdminService` e controller em
  `admin/notifications`, consulta de público sobre `tenant`, `subscription_state`,
  `tenant_balance`, `agent` e `message_log`).
- **Contratos**: schemas zod e views em `packages/contracts`.
- **Frontend**: página `/admin/notifications`, item no menu do `admin-provider.tsx`, cliente de API
  em `lib/` e testes.
- **Operação**: campanha grande leva alguns minutos para sair; o histórico mostra `PENDING`
  enquanto isso.
- Design de referência: `docs/superpowers/specs/2026-12-03-notificacoes-backoffice-design.md`.
