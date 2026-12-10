## Context

`InternalEngine.converse` faz um laço de chamadas ao OpenRouter com ferramentas; hoje só o resultado final e o consumo agregado (`engine_usage`) são guardados. O rastro (`engine_response_trace`) liga-se à mensagem do assistente por `assistant_message_id` NOT NULL com cascata, então uma mensagem que falha (erro lançado antes de gravar o histórico) não tem onde guardar nada. O tratamento de falha de entrega fica no canal (`DeliveryFailureHandler`, depois da DLQ) e não conhece o motor. Tokens e custo só podem aparecer no backoffice (spec de consumo: expõem a margem). Todo registro com texto de conversa é cifrado (`FieldCipher`) e todo acesso do backoffice ao texto grava auditoria antes de responder.

## Goals / Non-Goals

**Goals:**
- Ver, por resposta, cada chamada ao modelo e como terminou; ver as falhas no lugar onde a conversa é lida.
- Nada de texto de conversa nos registros novos, para não ampliar a superfície sensível.

**Non-Goals:**
- Guardar a resposta crua do provedor, métricas agregadas ou alertas por taxa de falha.
- Mudar quando o motor falha ou transfere (isso é das changes de resposta vazia e do canal).

## Decisions

**D1. Rodadas dentro do rastro, em coluna jsonb sem cifra.** `engine_response_trace.rounds`: lista de `{ finishReason, promptTokens, completionTokens, durationMs, toolCalls, step }` com `step` ∈ `first | tool_followup | retry | retry_nudge | plan_b`. Só números e códigos, então não precisa de cifra e a cascata da mensagem a apaga junto. Nulo nas respostas anteriores (a tela explica, como já faz com `recorded: false`). O laço de `converse` acumula a lista e `reply` a passa ao `rememberTrace`.

**D2. Falha em tabela própria.** `engine_failure_trace` (tenant, agente, `dialog_key`, `message_id` da mensagem de entrada, `reason`, `attempts`, `rounds` jsonb, `tools` jsonb só com `kind`, `name`, `outcome`, `durationMs`, `handed_off`, `handed_off_at`, `created_at`, `updated_at`), única por `(tenant_id, message_id)`: cada tentativa falha faz upsert e soma `attempts`, assim as novas tentativas do consumidor não geram uma linha cada. Sem argumentos nem retorno de ferramenta, sem texto: nada cifrado. Alternativa descartada: tornar `assistant_message_id` opcional em `engine_response_trace`, que misturaria rastro de resposta (cifrado, com texto) com falha (sem texto) e quebraria as consultas que assumem a ligação com a mensagem.

**D3. Códigos de motivo.** `EMPTY_RESPONSE`, `PROVIDER_UNAVAILABLE` (tempo esgotado, 5xx, rede), `PROVIDER_REJECTED` (recusa permanente, modelo sem ferramentas), `TOOL_ROUNDS_EXCEEDED`, `NOT_CONFIGURED`, `UNKNOWN`. Mapeados a partir de `OpenRouterChatError.kind` e `EngineError.kind`. A mensagem do erro nunca é gravada (pode carregar detalhe do provedor).

**D4. Quem grava.** `InternalEngine.reply` envolve o trabalho em try/catch: ao falhar, grava a falha sem esperar (como o rastro e o registro de ferramenta: falha ao gravar vira só log) e relança o mesmo erro, sem mudar o tratamento do consumidor. Limites de custo e áudio ignorado não são falha.

**D5. Marca de transferência por porta.** O `channel` não importa o interior do `engine`; o `engine` exporta pelo `index.ts` o `EngineFailureRepository` e o `DeliveryFailureHandler` chama `markHandedOff(tenantId, messageId)` depois de transferir com sucesso, com o `messageId` do motor (`messageIdOf`: `<tenantId>:<botId>:<messageId>`), o mesmo da falha gravada. A marca só atualiza: se não houver registro de falha da mensagem (por exemplo, falha que não passou pelo motor), nada é criado e a conversa mostra só a transferência já existente.

**D6. Visões.** `GET .../chats/:dialogId/messages` devolve, ao lado de `items`, a lista `failures` (`{ id, createdAt, category, handedOff, detail? }`), e a interface as intercala às mensagens pelo horário. O portal recebe só a categoria ("resposta", "provedor", "configuração") e a transferência; o `detail` (código, tentativas, rodadas e ferramentas) vai só ao backoffice, na mesma chamada já auditada com `agent.chats.view`. `AdminResponseTraceView.rounds` traz as rodadas com tokens; `ResponseTraceView` do portal não ganha rodadas. Paginação: cada página traz as falhas do intervalo de tempo que ela cobre.

**D7. Interface.** Janela do rastro, só no backoffice: seção "Chamadas ao modelo" com uma linha por rodada (n.º, `finishReason`, tokens, duração, etiqueta de nova tentativa/empurrão/resposta neutra). Lista de conversas: linha de aviso em tom de alerta no ponto da falha, com o texto da categoria no portal e o código no backoffice; clicar no aviso do backoffice abre as rodadas e as ferramentas da falha.

**D8. Retenção.** O job `conversation-retention` apaga `engine_failure_trace` pela mesma `ENGINE_HISTORY_RETENTION_DAYS`.

## Risks / Trade-offs

- Rodadas só existem para respostas novas → telas tratam `rounds` nulo, sem zerar números.
- Falha na gravação da falha não pode derrubar o tratamento da DLQ → gravação sem esperar, erro só em log.
- A regra de ligação por `message_id` depende do formato do id do motor → teste de integração com o formato real e plano B de criar a linha na marca.
- Tokens por rodada no backoffice repetem parte de `engine_usage` → aceito: o uso agregado segue sendo a fonte do débito e da margem; as rodadas são só diagnóstico.
