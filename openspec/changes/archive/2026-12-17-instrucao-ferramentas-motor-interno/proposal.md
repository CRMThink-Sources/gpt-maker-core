## Why

No motor interno o comportamento do agente manda usar uma ação pelo nome que o cliente vê ("Consultar cliente no CRM", "Registrar qualificação"), mas o modelo recebe ferramentas com outros nomes (`consultar_cliente`, `registrar_qualificacao_aded56`, `mcp_<conexão>_<ferramenta>`). Em teste no staging (Claude Haiku 4.5, sessão nova, primeira mensagem), o agente não chamou `consultar_cliente` embora a instrução mandasse e a ferramenta estivesse oferecida: o nome citado não existe entre as ferramentas e o modelo não faz a ligação sozinho. O mesmo vale para toda ferramenta citada pelo nome do cliente, então a correção deve ser geral e não só do CRM.

## What Changes

- O prompt de sistema do motor interno ganha, quando o agente tem ferramentas, um guia curto que liga o nome citado nas instruções à ferramenta que o modelo recebe: `"Consultar cliente no CRM" → consultar_cliente`, `"Registrar qualificação" → registrar_qualificacao_aded56`, e o nome original da ferramenta MCP → `mcp_<conexão>_<ferramenta>`.
- O guia também diz, em geral, que quando as instruções mandam usar uma ação ou ferramenta pelo nome, o modelo deve chamar a ferramenta correspondente, e que instrução "na primeira mensagem" vale para a primeira mensagem da sessão.
- Cada oferta de ferramenta passa a carregar o nome que o cliente vê (rótulo) além do nome técnico, para o guia ser montado sem consulta extra. O nome técnico e a definição enviada ao provedor não mudam.
- Sem mudança de função, de seed nem de republicação: vale para todas as funções já publicadas.
- Fora do escopo: consultar o CRM antes da primeira resposta sem depender do modelo (fica para depois, se o teste mostrar que ainda é preciso).

## Capabilities

### New Capabilities
<!-- nenhuma -->

### Modified Capabilities
- `agent-engine-tools`: novo requisito de guia de ferramentas no prompt (nome que o cliente vê → ferramenta oferecida), cobrindo intenções, ferramentas de CRM e ferramentas MCP.

## Impact

- `backend/src/modules/engine-tools/engine-toolbox.service.ts` (ofertas com rótulo), `engine-tools/crm-tools.ts` (rótulo fixo do CRM), `agent-mcp` (rótulo da ferramenta MCP já conhecido em `resolveAll`).
- `backend/src/modules/engine/internal-extensions.ts` (contrato `EngineToolbox.definitions`), `internal-prompt.ts` (seção do guia), `internal.engine.ts` (repasse).
- Testes unitários do prompt e do toolbox; sem migration, sem frontend, sem mudança de contrato com o GPTMaker.
- O prompt cresce algumas dezenas de caracteres por ferramenta; não consome o orçamento de 3000 caracteres do comportamento da função.
