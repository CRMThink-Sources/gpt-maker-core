# Tasks

## 1. Motor

- [x] 1.1 Pré-consulta no `InternalEngine.reply`: condições de D1, chamada sintética via `toolbox.run` (D2), em paralelo com a busca de conhecimento (D4). Verifica: teste unitário com toolbox falso: roda na primeira mensagem de canal com `consultar_cliente` oferecida; não roda com `past` não vazio, com `source` de teste ou sem a ferramenta.
- [x] 1.2 Montagem do par `assistant(tool_calls)` + `tool` após a mensagem do cliente, só com resultado `ok` (D3), e correção da troca da mensagem do cliente na recuperação de imagem para usar o índice. Verifica: testes unitários do que o modelo recebe com sucesso, com falha/limite (sem par) e com imagem recusada após a pré-consulta.
- [x] 1.3 Persistência: resultado em `toolResults` e trace em `toolTraces` (D5). Verifica: teste unitário em que `history.append` recebe a linha `TOOL` e o rastro traz a chamada, e a segunda mensagem não repete a consulta.

## 2. Prompt

- [x] 2.1 Ajustar o guia em `internal-prompt.ts` e a descrição de `consultar_cliente` (D6). Verifica: `internal-prompt.test.ts` e `crm-tools.test.ts` atualizados.

## 3. Integração e fechamento

- [x] 3.1 Teste de integração com portal simulado: primeira mensagem consulta uma vez, `engine_tool_call` gravado, segunda mensagem não consulta, Bitrix fora do ar responde sem os dados. Verifica: `npm run test:integration -w backend` no arquivo novo.
- [x] 3.2 Atualizar a nota de `engine`/`engine-tools` no `CLAUDE.md` com a pré-consulta. Verifica: texto conferido.
- [x] 3.3 CI local: `npm run build -w @gptmaker/contracts`, `format:check` (só nos arquivos tocados), `lint`, `typecheck`, `depcruise`, `npm test`. Verifica: tudo verde.

> Nota (2026-12-17): tarefas 3.1, 3.2, 3.3 marcadas com a confirmação do responsável de que a change foi aplicada e testada.
