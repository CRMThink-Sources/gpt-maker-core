## Context

`InternalEngine.converse` roda o laço de ferramentas. Hoje, quando uma rodada volta sem `toolCalls` e sem texto, tenta uma vez de novo com o dobro de `maxTokens` e `reasoningEffort: 'low'` (`emptyRetried`). Se vier vazio de novo, `process` lança `OpenRouterChatError('INVALID_RESPONSE')`; o consumidor trata como erro permanente, manda à DLQ e o `DeliveryFailureHandler` transfere o diálogo ao operador. Evidência (staging, 10/12/2026, mensagem `…:2304:2019744`): `registrar_qualificacao` ok em 1,7 s, depois duas respostas vazias de 2 tokens, DLQ e transferência. A ação já havia sido feita e o histórico da conversa não registrou nem a mensagem do cliente.

## Goals / Non-Goals

**Goals:**
- Resposta vazia depois de ferramenta bem-sucedida não vira transferência silenciosa nem deixa o cliente sem mensagem.
- Não mudar o caminho sem ferramenta, a contagem de ciclos nem o débito.

**Non-Goals:**
- Evitar que o modelo fique mudo (prompt, função), consulta prévia do CRM.

## Decisions

**D1. Empurrão só quando já houve ferramenta bem-sucedida.** "Bem-sucedida" = alguma chamada desta mensagem terminou com `outcome: 'ok'` (já está em `toolTraces`). Sem isso, o vazio segue o caminho atual. O empurrão é uma mensagem `user` anexada depois das mensagens de ferramenta: "As ações pedidas já foram executadas. Responda agora ao cliente, em texto, no tom e nas regras das instruções, com base nos resultados acima. Não repita as ações." A mensagem `user` é a única forma que todos os modelos do OpenRouter aceitam depois de `tool`; `system` no meio da conversa é recusado por alguns (Anthropic). Ela não entra no histórico gravado nem no débito de entrada além dos tokens reais.

**D2. A nova tentativa mantém o que já existe** (dobro de `maxTokens`, `reasoningEffort: 'low'`) e soma o empurrão; continua uma só nova tentativa extra, sem aumentar `ENGINE_MAX_TOOL_ROUNDS`.

**D3. Resposta neutra se ainda vazio com ferramenta ok.** O motor devolve um texto fixo em português ("Certo, anotei as suas informações. Só um instante, por favor.") como conteúdo da resposta, com `applyReplySettings` normal. Alternativa descartada: manter o erro e deixar o operador assumir, que é o comportamento que gerou o problema (ação feita, cliente sem mensagem). Texto sem promessa (não diz que vai transferir) para não contradizer o que o agente faria em seguida. Fica em constante exportada, para o cliente poder trocá-la depois sem mexer no laço.

**D4. Visibilidade.** `logger.warn` com `messageId`, `agentId`, `finishReason` e os nomes das ferramentas que rodaram. O rastro da resposta não ganha marca: `AdminToolCallKind` (contrato compartilhado com o frontend) não tem um tipo de motor, e ampliar o contrato não vale por este corte; o log é a única marca do plano B.

## Risks / Trade-offs

- Modelo pode responder vazio também ao empurrão → cai no plano B (D3), nunca em falha.
- Resposta neutra repetida em toda mensagem pós-ferramenta de um modelo defeituoso → o log do D4 permite detectar; um alerta por taxa fica fora deste corte.
- O empurrão como mensagem `user` pode ser lido como fala do cliente → texto curto, imperativo e marcado como instrução do sistema; não é gravado no histórico.
