## Context

`InternalEngine.converse` monta `messages` e chama `this.chat.complete({ model, messages, tools, maxTokens, reasoningEffort })`; a lista `messages` é mutada a cada rodada (resultado de ferramenta, empurrão), então a request precisa ser capturada no momento da chamada. As rodadas já guardam os números (`sink.rounds`) e vão para `engine_response_trace.rounds` ou `engine_failure_trace.rounds`. O prompt de sistema já é gravado cifrado no rastro. Todo registro com texto de conversa é cifrado com `FieldCipher`, e todo acesso do backoffice ao texto grava auditoria antes de responder (falha ao gravar = 503).

## Goals / Non-Goals

**Goals:**
- Ver a request e a response completas de qualquer chamada recente, a partir da linha da rodada.
- Custo de espaço limitado e previsível: retenção de 7 dias e compressão.
- Produção intocada: a gravação só acontece com a variável ligada.

**Non-Goals:**
- Reproduzir (re-executar) uma chamada, comparar chamadas ou buscar por conteúdo.
- Guardar o conteúdo além de 7 dias ou por portal com prazos diferentes.
- Expor request/response ao portal.

## Decisions

**D1. Tabela própria `engine_call_payload`.** Colunas: `id`, `tenant_id`, `agent_id`, `message_id` (o `message_id` da mensagem de entrada, o mesmo do rastro, da falha e do uso), `call_index` (posição da chamada na resposta), `request` e `response` (texto cifrado com `FieldCipher`; o texto cifrado é o JSON comprimido em gzip e codificado em base64; `response` nulo se a chamada falhou), `truncated` boolean, `error_kind` (nulo) e `created_at`. Única por `(tenant_id, message_id, call_index)`; índice em `created_at` para a retenção. Nova tentativa da mesma mensagem sobrescreve a posição (vale a última). Alternativa descartada: colocar o conteúdo dentro de `rounds` jsonb, que incha o rastro de 90 dias e impediria apagar só o conteúdo.

**D2. Ligação com a rodada.** Cada entrada de `rounds` ganha `callIndex` (igual ao `call_index` do conteúdo), ausente quando a gravação estava desligada. A chamada que falhou no provedor também ganha uma rodada (`finishReason: 'error'`, tokens zero), para poder ser aberta. Para uma resposta, a chave é o `message_id` guardado no rastro (a rota resolve o id da mensagem do assistente para ele); para uma falha, o `message_id` da falha. Sem FK: se o conteúdo expirou, a linha da rodada continua.

**D3. Captura.** Em `converse`, antes de `complete`, serializa-se a request (`model`, `messages` com o prompt de sistema, `tools`, `maxTokens`, `reasoningEffort`) e, depois, a response (`text`, `toolCalls` com argumentos, `finishReason`, `usage`). Os dois ficam no `CallSink` (`payloads`), e a gravação sai junto do rastro (resposta) ou da falha, sem esperar, como o resto: falha ao gravar vira log. Chamada que falhou no provedor grava a request e `error_kind` (código do `OpenRouterChatError`, nunca a mensagem). Só roda com `ENGINE_CALL_PAYLOAD_ENABLED=true` e `source === 'channel'` (teste do agente não grava).

**D4. Imagens.** Partes de imagem das mensagens são trocadas por `{ type: 'image', omitted: true, bytes: <n> }` antes de serializar; base64 nunca é gravado.

**D5. Teto e compressão.** JSON → gzip → cifra. Antes de comprimir, cada string maior que 64 KB é cortada e o registro leva `truncated = true`; o modal mostra o aviso. O teto vale por campo, não derruba a gravação.

**D6. Retenção separada.** `ENGINE_CALL_PAYLOAD_RETENTION_DAYS` (inteiro positivo, padrão 7). O job `conversation-retention` apaga `engine_call_payload` em lote pelo `created_at`, no mesmo laço que já apaga falhas. Nenhuma outra tabela é tocada. A cascata da mensagem também apaga o conteúdo da resposta.

**D7. Leitura auditada.** `GET /admin/tenants/:t/agents/:a/chats/:dialogId/messages/:messageId/calls/:callIndex` (e variante para falha por `failureId`) devolve `{ expired, truncated, errorKind, request, response }`. Grava `agent.chats.view` (ids, sem texto) antes de responder e falha com 503 se não gravar, igual às demais rotas de conversa. Conteúdo expirado ou nunca gravado responde `expired: true`, sem erro. A rota só existe no backoffice.

**D8. Interface.** Em `ModelRoundsTable`, a linha vira botão (teclado e leitor de tela) que abre o modal com as abas Request e Response, JSON indentado, botão de copiar e aviso de truncamento. Estado "conteúdo expirado" ou "não gravado" quando for o caso. Reaproveita `Modal`, `CopyButton` e `prettyJson`.

## Risks / Trade-offs

- **Espaço:** cerca de 5 a 20 KB por chamada antes de comprimir; gzip tipicamente reduz de 5 a 10 vezes. Com 7 dias e a flag só no staging, o consumo é pequeno. Mitigação: ver o tamanho real da tabela no staging antes de qualquer decisão sobre produção.
- **Dado sensível:** o conteúdo inclui dados de clientes e retornos de ferramentas. Mitigação: cifra, retenção curta, flag desligada por padrão, só backoffice e auditoria na leitura.
- **Latência:** serializar e comprimir roda fora do caminho crítico (depois da resposta, sem esperar). O custo extra é desprezível frente à chamada ao modelo.
- **Duplicação do histórico entre chamadas:** aceita pelo prazo curto; compressão reduz bastante por ser texto repetido.
