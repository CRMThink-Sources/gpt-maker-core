## 1. Investigação

- [x] 1.1 Confirmar num portal real se há método de REST para vincular o chat da Linha Aberta ao negócio novo e se `crm.deal.get` devolve `CATEGORY_ID`; registrar em `docs/bitrix-observado.md` e ajustar D4

## 2. Executor

- [x] 2.1 `UPSERT_DEAL`: ler o negócio vinculado, comparar o funil, atualizar no funil certo e criar no funil diferente (contato e empresa do vínculo); `previousDealId` no resultado
- [x] 2.2 Reaproveitar o negócio criado pela mesma intenção nas últimas 24 h (D5)
- [x] 2.3 Estado compartilhado da execução no `IntentionRunner`: `TIMELINE_COMMENT` e demais passos preferem o negócio do `UPSERT_DEAL`

## 3. Testes e verificação

- [x] 3.1 Unitários do executor: funil igual, funil diferente, sem vínculo, falha ao ler, reaproveitamento, comentário no negócio novo
- [x] 3.2 Teste do runner: estado compartilhado entre os passos da execução
- [x] 3.3 `npm run build -w @gptmaker/contracts`, format:check, lint, typecheck, depcruise e `npm test`
- [x] 3.4 No staging: acrescentar o passo de comentário à função do SDR no backoffice, republicar, repetir a conversa com o negócio vinculado em outro funil e conferir o negócio novo e o comentário no Bitrix
- [x] 3.5 Arquivar a change (CLAUDE.md já atualizado)

> Nota (2026-12-17): tarefas 1.1, 3.4, 3.5 marcadas a pedido do responsável para o arquivamento; a execução delas não foi verificada nesse momento.
