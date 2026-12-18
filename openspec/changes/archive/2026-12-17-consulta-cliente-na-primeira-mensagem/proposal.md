# Proposal

## Why

Hoje a identificação do cliente no CRM depende de o modelo decidir chamar `consultar_cliente`. Em modelos mais fracos, ou quando o prompt do cliente não cita a ferramenta, a consulta não acontece, e o agente responde sem saber quem é o contato, o que gera erro e retrabalho. Como a consulta não recebe argumentos (o cliente é o do diálogo) e o prompt já orienta a usá-la "no início do atendimento", o motor pode fazê-la sozinho na primeira mensagem.

## What Changes

- No motor interno, na primeira mensagem da sessão de um diálogo de canal, se o agente tem acesso ao CRM habilitado, o motor executa `consultar_cliente` antes de chamar o modelo, sem esperar que ele peça.
- O resultado entra na conversa como uma chamada de ferramenta já respondida, logo após a mensagem do cliente, e o modelo responde com o cliente identificado em contexto.
- A execução é uma execução comum de ferramenta: grava `engine_tool_call`, entra no rastro da resposta e, em caso de sucesso, no histórico da sessão (linha `TOOL`), de modo que as mensagens seguintes já a veem e o modelo não repete a consulta.
- Falha, tempo esgotado, limite de chamadas ou cliente não identificado nunca derrubam a mensagem: o motor segue sem o resultado e o modelo ainda pode chamar a ferramenta por conta própria.
- Roda em paralelo com a busca de conhecimento, sem somar latência.
- Vale para todo agente com acesso ao CRM habilitado, sem opção por agente. Só conversa real: o chat de teste do agente não dispara a consulta.
- O texto da ferramenta e do guia do prompt passa a dizer que, na primeira mensagem, a consulta já vem feita.

## Capabilities

### New Capabilities

Nenhuma.

### Modified Capabilities

- `agent-engine-tools`: nova exigência de consulta automática do cliente na primeira mensagem da sessão.

## Impact

- `backend/src/modules/engine/internal.engine.ts` (pré-consulta e montagem das mensagens) e `internal-prompt.ts` (texto do guia).
- `backend/src/modules/engine-tools/` (descrição da ferramenta; reaproveita `run`, sem mudança de contrato do `ENGINE_TOOLBOX` além de expor se a consulta está disponível).
- Uma chamada a mais ao Bitrix24 por conversa nova de agente com CRM, contada no limite de 60 chamadas por minuto por agente.
- Sem migration, sem mudança em `@gptmaker/contracts` e sem mudança de frontend.
