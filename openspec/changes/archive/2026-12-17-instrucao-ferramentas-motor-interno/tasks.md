## 1. Rótulos nas ofertas de ferramenta

- [x] 1.1 Tipar a oferta `{ tool: ChatTool; label?: string }` e mudar `EngineToolbox.definitions` em `engine/internal-extensions.ts`
- [x] 1.2 `engine-toolbox.service.ts`: rótulo da intenção (`intention.name`), de `consultar_cliente` ("Consultar cliente no CRM") e da ferramenta MCP (nome original do servidor, exposto por `McpRuntimeService.offers`)
- [x] 1.3 `internal.engine.ts`: enviar ao provedor só `tool` e repassar os rótulos ao prompt; ajustar o trace (`tools` por nome técnico, sem mudança)

## 2. Guia no prompt

- [x] 2.1 `internal-prompt.ts`: seção do guia com a regra geral e uma linha por ferramenta com rótulo diferente do nome técnico, com teto de linhas e de caracteres e tratamento de `<<<`/`>>>`
- [x] 2.2 Incluir o guia em `buildSystemPrompt` após `TOOL_RESULT_RULE`, só com ferramentas

## 3. Testes

- [x] 3.1 Unitários do prompt: intenção, CRM, MCP, ferramenta sem rótulo, rótulo com `>>>`, teto, agente sem ferramentas
- [x] 3.2 Unitários do toolbox: rótulos por origem e definição enviada ao provedor inalterada
- [x] 3.3 Atualizar os dublês MCP (`McpOffer.label`); os dublês de `EngineToolbox` seguem valendo, pois `offers` é opcional

## 4. Verificação

- [x] 4.1 `npm run build -w @gptmaker/contracts`, format:check, lint, typecheck, depcruise e `npm test`
- [x] 4.2 No staging, repetir a conversa que falhou (contato novo, Haiku 4.5) e conferir no rastro a chamada de `consultar_cliente` na primeira mensagem
- [x] 4.3 Atualizar `CLAUDE.md` (módulo `engine`) e arquivar a change

> Nota (2026-12-17): tarefas 4.2, 4.3 marcadas a pedido do responsável para o arquivamento; a execução delas não foi verificada nesse momento.
