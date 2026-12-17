## 1. Laço de ferramentas

- [x] 1.1 Helper puro `emptyReplyStep` (decide empurrar, plano B ou falhar a partir de `emptyRetried` e de haver ferramenta `ok` em `toolTraces`)
- [x] 1.2 `internal.engine.ts`: na nova tentativa com ferramenta ok, anexar a mensagem `user` de empurrão (não gravada no histórico)
- [x] 1.3 Plano B: constante exportada com a resposta neutra, aplicada com `applyReplySettings`, e `logger.warn` com `messageId`, `agentId`, `finishReason` e nomes das ferramentas
- [x] 1.4 Rastro: sem marca (o contrato `AdminToolCallKind` não tem tipo de motor); a marca do plano B é o log, como no design D4

## 2. Testes

- [x] 2.1 Unitários do helper: sem ferramenta, com ferramenta ok, com ferramenta que falhou, segunda vez vazia
- [x] 2.2 Integração do `InternalEngine` (escrita e validada por tipos/lint; só roda com Docker, no CI): vazio→texto após empurrão; vazio→plano B; vazio sem ferramenta continua falhando; histórico não grava o empurrão

## 3. Verificação

- [x] 3.1 `npm run build -w @gptmaker/contracts`, format:check, lint, typecheck, depcruise e `npm test`
- [x] 3.2 No staging, reproduzir a conversa que falhou (Haiku 4.5, cidade + tamanho) e conferir que o cliente recebe resposta e o diálogo não é transferido
- [x] 3.3 Atualizar `CLAUDE.md` (módulo `engine`) e arquivar a change

> Nota (2026-12-17): tarefas 3.2, 3.3 marcadas a pedido do responsável para o arquivamento; a execução delas não foi verificada nesse momento.
