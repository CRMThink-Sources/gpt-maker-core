# Tasks

## 1. Banco e contratos

- [x] 1.1 Em `shared/database/schema/notifications.ts`, adicionar `BROADCAST` ao enum, a tabela `broadcast` (id, `idempotency_key` único, título, textos jsonb, modo e filtro do público, `tenant_count`, `created_by`, `created_at`) e `notification_log.broadcast_id` com índice; rodar `npm run db:generate -w backend` e conferir que `git status backend/drizzle` só tem a migration nova
- [x] 1.2 Em `packages/contracts`, criar os schemas zod (filtro do público, pré-visualização, criação com `idempotencyKey`/textos/`tenantIds`, views de lista e detalhe) com testes de validação (pt-BR obrigatório, 1000 caracteres, 500 portais); `npm run build -w @gptmaker/contracts` e `npx vitest run` em `packages/contracts` passam

## 2. Fila de avisos (módulo notifications)

- [x] 2.1 Implementar `NotificationService.enqueueBroadcast` (transação: campanha + uma linha `PENDING` por portal, texto no idioma do portal com queda para pt-BR e prefixo, `dedupe_key` = id da campanha, idempotência por chave) exportado em `index.ts`; teste de integração cobre idioma, queda para pt-BR e repetição da mesma chave sem duplicar
- [x] 2.2 Alterar `dispatchPending` para ordenar `BROADCAST` depois dos demais tipos e limitar campanhas a uma cota do lote; teste de integração com muitas linhas `BROADCAST` e um `CREDIT_ZERO` mostra o urgente enviado no primeiro lote

## 3. Backoffice (API)

- [x] 3.1 Criar `BroadcastAudienceService` (filtros: trial não ativado com "instalado há N dias", status da assinatura, saldo zerado, sem agente ativo, sem mensagens há N dias, idioma; só `ACTIVE`) e `POST admin/notifications/audience/preview`; testes de integração com um portal por caso de filtro
- [x] 3.2 Criar `POST admin/notifications/broadcasts` (só ADMIN): validar textos, `tenantIds` existentes e não desinstalados, limite de 500, chamar `enqueueBroadcast` e registrar auditoria; testes cobrem operador sem papel ADMIN recusado, portal desinstalado recusado, auditoria gravada e duplo clique com a mesma chave
- [x] 3.3 Criar `GET admin/notifications/broadcasts` e `GET .../:id` (totais por situação e detalhe por portal com tentativas e último erro); teste de integração confere totais e motivo de falha; registrar controller e serviços no `BackofficeModule` e rodar `npm run depcruise`

## 4. Frontend `/admin/notifications`

- [x] 4.1 Cliente de API em `frontend/src/lib` e lógica pura de seleção do público (filtro, ajuste manual, resumo por idioma), com testes sem renderizar
- [x] 4.2 Página `/admin/notifications` e item "Notificações" em `admin-provider.tsx`: compor (pt-BR/en/es com contador), público por filtro e busca manual com caixas de seleção, resumo e confirmação, botão desativado para quem não é ADMIN, geração da `idempotencyKey` por envio; testes de componente descrevem o comportamento visível (resumo antes de enviar, confirmação, botão desativado)
- [x] 4.3 Histórico e detalhe de campanha na página, com aviso de que campanhas grandes levam alguns minutos; teste de componente cobre a lista e o detalhe com falha

## 5. Fechamento

- [x] 5.1 Documentar a aba no `docs/runbook.md` (como disparar, filtro de trial, o que significa `FAILED`) e verificar que o texto bate com o comportamento
- [x] 5.2 Rodar o CI local: `npm run build -w @gptmaker/contracts`, `npm run format:check && npm run lint && npm run typecheck && npm run depcruise`, `npm test` e `npm run test:integration -w backend`; revisão com `revisor-codigo`, `guardiao-migracoes`, `auditor-multitenant` e `revisor-frontend`
