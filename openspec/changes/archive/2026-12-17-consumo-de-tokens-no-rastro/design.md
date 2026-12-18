# Design

## Context

- `engine_usage` (um registro por resposta, chave única `message_id`) tem `prompt_tokens`, `completion_tokens`, `embedding_tokens`, `embedding_cost_usd`, `estimated_cost_usd`, `reported_cost_usd` e `model_id`. É gravado de forma **assíncrona** pelo consumidor `usage.response` do worker (`billing/usage-debit.consumer.ts`), depois que a resposta é publicada.
- `engine_response_trace.message_id` é a mesma chave do evento de uso, então os dois se ligam sem campo novo.
- `ChatsService.trace` atende o portal e `adminTrace` atende o backoffice (depois da auditoria `agent.chats.view`). `AdminResponseTraceView` já existe para o que só o backoffice vê (o prompt enviado).
- A janela do rastro é compartilhada; o prompt só aparece com `showPrompt`, que só o backoffice liga.
- O custo estimado soma tokens × preço gravado do modelo e a embedding; o reportado vem do OpenRouter e pode ser menor (cache).

## Goals / Non-Goals

**Goals:**
- Mostrar o consumo de cada resposta no backoffice, com o mesmo cuidado de isolamento do prompt enviado.
- Não criar schema nem armazenamento novo.

**Non-Goals:**
- Mostrar consumo no portal.
- Margem em reais por resposta (a tela de uso agregado já a calcula).
- Número de rodadas de ferramenta e tokens lidos do cache (não são gravados hoje).

## Decisions

**D1. Ler de `engine_usage`, sem coluna nova.**
Um método `ChatsRepository.usageOf(tenantId, agentId, messageId)` seleciona o registro com `engine_usage.tenant_id`, `agent_id` e `message_id` e junta `ai_model` para o id do modelo no OpenRouter (`openrouter_model_id`, com `display_name` como alternativa). Os `numeric` voltam como texto do driver e são convertidos para número. Alternativa descartada: copiar o consumo para o rastro (duplica dado e perde o preenchimento do worker).

**D2. A ligação é o `message_id` do rastro.**
`ResponseTraceRepository.findByAssistantMessage` passa a devolver também o `messageId` (campo interno, que não vai ao portal). `ChatsService.load` o usa, com `withUsage`, para chamar `usageOf`. Tenant e agente já foram validados antes, e a consulta filtra os dois de novo.

**D3. Só `adminTrace` carrega o uso.**
`ChatsService.trace` (portal) não chama `usageOf` e seu tipo não muda. `adminTrace` devolve `AdminResponseTraceView` com `usage: ResponseUsageView | null`. Assim como no prompt, o portal não tem como pedir o consumo: nem é lido do banco.

**D4. Uso ainda não gravado é normal.**
O worker grava `engine_usage` depois de publicar a resposta, então por instantes o rastro existe sem uso. `usage: null` nesse caso, e a tela explica. Não se espera nem se tenta de novo.

**D5. Tipo.**
`ResponseUsageView`: `model: string`, `promptTokens`, `completionTokens`, `embeddingTokens` (inteiros), `estimatedCostUsd: number`, `reportedCostUsd: number | null`. O custo da embedding já está somado no estimado (como em `engine_usage`); a tela o diz.

**D6. Tela.**
Em `response-trace-modal.tsx`, a seção "Consumo" vem logo abaixo do resumo, só quando `showPrompt` é verdadeiro (prop já explícita do backoffice, que passa a significar "visão do operador"; renomear para `operatorView` fica fora do escopo para não mexer em todos os chamadores). Mostra os números em lista de descrição, o custo em USD com 5 casas e, sem `usage`, a explicação. Textos em pt-BR, en e es.

## Risks / Trade-offs

- **Exposição da margem:** os números só saem pelo backoffice, depois da auditoria; o portal não tem rota nem campo. Há teste de que a resposta do portal não traz `usage`.
- **Estimado × reportado:** divergem em modelos com cache (o estimado superestima). A tela mostra os dois com uma nota, para não induzir a leitura errada.
- **Nome da prop:** `showPrompt` agora controla duas seções. Aceito por ora; um rename é uma mudança separada.
- **Uso ausente por instantes:** a tela explica, sem poluir com erro.
