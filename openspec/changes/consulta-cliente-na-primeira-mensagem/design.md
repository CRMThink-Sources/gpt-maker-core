# Design

## Context

`InternalEngine.reply` monta o prompt, busca conhecimento e entra em `converse`, onde o modelo decide as ferramentas e `toolbox.run` as executa. `consultar_cliente` não recebe argumentos e já é oferecida quando o CRM do agente não está `disabled`. O resultado de sucesso é `reusable`: vira linha `TOOL` e volta a cada mensagem da sessão no prompt (`known`).

## Decisions

**D1. Onde roda: no `reply`, antes de `converse`.** O motor decide a pré-consulta depois de conhecer `offered` e `past`. Condições: `input.source === 'channel'`, `consultar_cliente` presente em `tools`, e `past` vazio (primeira mensagem da sessão, já filtrada por `since`). `past` vazio cobre a reabertura do diálogo e dispensa uma consulta extra ao banco. Se a primeira tentativa falhou, as mensagens seguintes ainda têm `past` não vazio e não repetem: o modelo continua podendo chamar a ferramenta.

**D2. Chamada sintética pelo `toolbox.run`.** Reaproveita validação do CRM, limite de 60/min, tempo máximo, `engine_tool_call` e o rastro, sem caminho paralelo. A chamada tem id próprio (`pre_<messageId>`) e `arguments: '{}'`. `run` nunca lança, então a falha só vira texto de resultado.

**D3. Formato para o modelo.** Mensagens: system, histórico, user, `assistant(tool_calls)` e `tool`. Só entra o par quando o resultado foi `ok`. Em falha, limite ou cliente não identificado (`outcome` diferente de `ok`) o par não é montado e o modelo não vê nada: a descrição da ferramenta continua valendo para ele pedir sozinho. A recuperação de imagem recusada em `converse` troca a mensagem do cliente por posição; ela passa a guardar o índice da mensagem em vez de assumir que é a última.

**D4. Paralelismo.** A pré-consulta inicia antes da busca de conhecimento e é aguardada junto (`Promise.all`); só depende de `tools`, que já foi calculada. Como `offers` vem antes da busca hoje, a ordem passa a ser: `offers`, depois conhecimento e pré-consulta em paralelo.

**D5. Persistência.** O resultado `reusable` entra em `toolResults` e o trace em `toolTraces`, ambos passados a `converse`, de modo que `history.append` grava a linha `TOOL` e `rememberTrace` o rastro, como nas demais ferramentas. Nenhuma rodada de modelo é registrada para a pré-consulta (`rounds`) porque não houve chamada ao modelo.

**D6. Prompt.** O guia de ferramentas e a descrição de `consultar_cliente` passam a dizer que, na primeira mensagem, a consulta já vem feita e não deve ser repetida. A linha de `known` já impede repetir nas mensagens seguintes.

**D7. Sem opção por agente.** Decisão do produto: vale para todo agente com CRM habilitado. O custo é uma chamada ao Bitrix24 por conversa nova.

## Risks

- Chamada ao Bitrix24 mesmo quando o cliente só cumprimenta: aceito (D7); o prompt já pede a consulta no início.
- Consome 1 das 60 chamadas/min do agente: em pico de conversas novas pode reduzir o que sobra para o modelo; ao atingir o limite, a pré-consulta só é pulada (D3).
- Atraso até o tempo máximo da ferramenta se o Bitrix24 travar: limitado ao timeout já existente de CRM e em paralelo com o conhecimento.
