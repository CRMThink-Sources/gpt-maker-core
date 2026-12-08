# Design

## Context

- `InternalEngine.reply` monta o prompt (`buildSystemPrompt`), carrega o histórico (`history.load`) e as ferramentas (`toolbox.definitions`) e chama o modelo em `converse` (`internal.engine.ts:107-145`). Nada disso é guardado: só o histórico, os trechos de conhecimento e as ferramentas executadas.
- O rastro já tem o caminho certo: `rememberTrace` (sem esperar, falha só em log) → `buildTraceBlobs` → `ResponseTraceRepository.record` → `engine_response_trace` (cifrado, apagado em cascata com a mensagem do agente, só para `source === 'channel'`).
- `ChatsService.trace` atende o portal (`chats.controller.ts`, `AppAuth('manage')`) e o backoffice (`AgentAdminService`, que audita `agent.chats.view` antes e devolve 503 se não gravar). O tipo `ResponseTraceView` é o mesmo para os dois, então qualquer campo novo nele chegaria ao portal.
- O prompt de uma resposta tem cerca de 3 a 4 KB; o comportamento da função (até 3000 caracteres) é o maior bloco.

## Goals / Non-Goals

**Goals:**
- Gravar o que foi enviado ao modelo em cada resposta de conversa real, com a mesma cifra, truncamento e retenção do rastro.
- Mostrar no backoffice, sob a auditoria existente, e **nunca** no portal.
- Não afetar a resposta ao cliente nem a latência.

**Non-Goals:**
- Mostrar o prompt no portal do cliente.
- Deduplicar a parte fixa por versão do comportamento (otimização futura, ver riscos).
- Reconstituir prompts de respostas anteriores.
- Gravar o prompt do teste do agente.

## Decisions

**D1. Uma coluna nova no rastro, e não uma tabela.**
`engine_response_trace` ganha `prompt` (texto cifrado, nulo). Um registro por resposta, apagado em cascata com a mensagem, herda a retenção e o isolamento por tenant e agente sem código novo. Alternativa descartada: tabela de snapshots por hash de comportamento (menos bytes, mas exige coleta de lixo própria e junta dados de respostas diferentes); fica como otimização se o custo pesar.

**D2. O que é gravado.**
JSON cifrado `{ system, model, maxTokens, historyMessages, tools }`: `system` é o prompt de sistema como enviado (truncado em 16.000 caracteres, com `truncated`), `model` é o id do OpenRouter, `maxTokens` é o limite da primeira chamada, `historyMessages` é a quantidade de mensagens de histórico enviadas e `tools` são só os nomes das ferramentas oferecidas. As definições completas (descrições e esquemas) não são gravadas: elas vêm das intenções e podem ser lidas no agente. O prompt traz o resultado de ferramentas e dados do CRM (já gravados cifrados no histórico e no rastro com a mesma retenção), então não amplia a exposição.

**D3. Captura no ponto em que o prompt é montado.**
`InternalEngine.reply` já tem `system`, `model.openrouterModelId`, `outputReserve`, `past.length` e `tools`. Monta o objeto ali e o passa a `rememberTrace` junto dos trechos e das ferramentas. `buildTraceBlobs` ganha o quarto blob. Não se captura dentro de `converse` nem no cliente HTTP, porque o prompt é o mesmo em todas as rodadas de ferramenta e assim não se grava duas vezes.

**D4. Falha ou campo ausente nunca derruba nada.**
A gravação segue o padrão de `rememberTrace` (fora do caminho da resposta, falha só em log técnico sem conteúdo). A leitura trata `prompt` nulo como "sem prompt gravado" e um JSON ilegível também (mesma tolerância de `parseTraceBlob`).

**D5. Separar o tipo do portal e o do backoffice.**
`ResponseTraceView` fica como está. Um novo `AdminResponseTraceView = ResponseTraceView & { prompt: PromptSentView | null }` é o que o backoffice recebe. `ChatsService` ganha o método `adminTrace` (o `trace` do portal segue sem o campo): só o `AgentAdminService` o chama, depois de auditar, e o repositório só lê a coluna com `withPrompt`. O portal (`ChatsController`) não tem como pedir o prompt, e o campo nem é lido do banco quando `withPrompt` é falso (o repositório devolve `prompt` apenas se pedido), de modo que um erro de camada de tela não o vaza. Alternativa descartada: omitir o campo só na serialização do portal; um esquecimento futuro o exporia.

**D6. Tela do backoffice.**
Em `chats-tab.tsx`, o rastro de cada resposta ganha um bloco recolhido "Prompt enviado" com o texto do prompt em bloco de código (rolável), o modelo, o limite de saída, o tamanho do histórico, as ferramentas e o aviso de truncado. Sem prompt, mostra uma explicação (resposta anterior ao recurso ou apagada pela retenção). Textos nos três idiomas (pt-BR, en, es) do admin, como o resto da tela.

**D7. Migration.**
`db:generate` cria a migration de `ADD COLUMN prompt text` nula e sem default: instantânea e compatível com as linhas antigas. Nenhuma migration existente é editada.

## Risks / Trade-offs

- **Armazenamento:** cerca de 3 a 4 KB por resposta (até 16 KB no pior caso), cifrado, com a retenção do histórico. Mitigação futura: guardar a parte fixa uma vez por hash da versão do comportamento.
- **Dado sensível:** o prompt pode conter o texto do comportamento do cliente e resultados do CRM. Mitigação: cifra em repouso, leitura só com auditoria `agent.chats.view`, ausência total no portal e retenção igual à do histórico.
- **Vazamento para o portal por mudança futura:** o campo só é lido do banco com `withPrompt: true`, e há teste que garante que a rota do portal nunca o devolve.
- **Prompt truncado** pode esconder o fim (as regras finais e a data): o limite de 16.000 caracteres fica bem acima do que o comportamento (3000) permite; o aviso de truncado cobre o resto.
- **Respostas antigas** não têm o prompt: a tela explica em vez de mostrar vazio.
