# Tasks

## 1. Local da nota (bloqueia o grupo 3)

- [ ] 1.1 Testar no staging, com contato externo real, as opções do design D6 e registrar no design.md o método escolhido, os canais testados e o escopo do app exigido; conferir que o contato não recebeu a nota

## 2. Geração do resumo (`engine`)

- [x] 2.1 Gerador do resumo (design D3) com histórico e resultados de ferramenta da sessão mais a mensagem que provocou a transferência, no modelo de `HANDOFF_NOTE_MODEL`; verificar com testes unitários de sessão, mensagem barrada e saída inválida
- [x] 2.2 Montagem sem IA (design D4); verificar com testes unitários, inclusive sem histórico
- [x] 2.3 Registrar o uso com `source = 'handoff_note'` e tratar a origem nas consultas de uso, custo e margem (design D5); verificar com teste de que não conta como resposta nem debita e de que modelo fora do catálogo não impede a nota

## 3. Fila e entrega (`channel`)

- [x] 3.1 Fila `channel.handoff-note`, `HANDOFF_NOTE_ENABLED`, `HANDOFF_NOTE_MODEL` e `.env.example`; verificar com teste de env (padrão desligado)
- [x] 3.2 Pedir a nota nos três caminhos de transferência, só para motor interno e nunca em teste; verificar com testes de que falha ao enfileirar não afeta a transferência e que agente do GPTMaker não publica
- [ ] 3.3 Consumidor: deduplicação (design D2), motivo no idioma do portal e publicação pelo método de 1.1; verificar com testes de nota única, nova transferência, publicação recusada e ausência de texto nos logs
- [ ] 3.4 Teste de integração: transferência gera uma nota; rodar `npm run test:integration -w backend`
- [ ] 3.5 Atualizar `CLAUDE.md` e `docs/runbook.md` (chave, modelo e seu cadastro no catálogo, local da nota, como diagnosticar); conferir o texto contra o código

## 4. Verificação

- [ ] 4.1 `npm run format:check && npm run lint && npm run typecheck && npm run depcruise && npm test`
- [ ] 4.2 No staging com a chave ligada, transferir por intenção e fora do horário e conferir a nota e que o contato não a recebe
