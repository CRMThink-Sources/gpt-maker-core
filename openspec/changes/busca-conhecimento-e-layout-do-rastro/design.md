# Design

## Context

- `InternalEngine.reply` chama `knowledge.search({ tenantId, agentId, text })` com o texto da última mensagem do cliente, **antes** de carregar o histórico (o orçamento de histórico depende do prompt, que depende dos trechos). `KnowledgeService.search` gera o embedding e `KnowledgeRepository.search` filtra por tenant, agente, validade e `distance <= KNOWLEDGE_MAX_DISTANCE` (0,6), com `KNOWLEDGE_TOP_K` (4).
- A consulta vazia por distância é indistinguível de "sem base" ou "falha": o rastro só guarda os trechos usados.
- A janela do rastro (`response-trace-modal.tsx`) é compartilhada pelo portal e pelo backoffice (`showPrompt` só no backoffice) e usa o `Modal` comum.
- O histórico da sessão já tem `sessionStart` (`dialog_state.session_started_at`) e `ConversationHistoryService`.

## Goals / Non-Goals

**Goals:**
- Mensagens curtas e perguntas de continuação acharem trechos relevantes.
- Saber, por resposta, por que a busca veio vazia.
- Janela do rastro legível, com resumo e blocos copiáveis.

**Non-Goals:**
- Reescrever a pergunta com um modelo, busca híbrida, mudar os limites padrão.
- Mostrar conteúdo extra no portal.

## Decisions

**D1. Contexto só para mensagem curta.**
Se o texto do cliente tem até 60 caracteres, a consulta é `"<última pergunta do agente, até 300 caracteres>\n<texto do cliente>"`; acima disso, só o texto. Mensagens longas já carregam o assunto, e misturar contexto nelas dilui o vetor. Os dois números são constantes no código (`SHORT_MESSAGE_CHARS`, `CONTEXT_CHARS`), ajustáveis depois por ambiente se precisar. Alternativa descartada: sempre concatenar (piora perguntas de conteúdo); reescrever com LLM (custo e latência por resposta).

**D2. Buscar a última mensagem do agente à parte.**
Novo método `ConversationHistoryService.lastAssistantMessage(tenantId, agentId, contextId, since)`: uma consulta leve (`ORDER BY created_at DESC LIMIT 1`, role `ASSISTANT`, `created_at >= since`), decifrada. Não reordena o fluxo do `reply` (o histórico completo continua carregado depois, com o orçamento). Alternativa descartada: carregar o histórico antes da busca (exigiria estimar o orçamento sem os trechos).

**D3. A busca devolve o motivo, sem texto.**
`KnowledgeRepository.search` passa a ordenar por distância e pegar os `limit` mais próximos **sem** filtrar por distância no SQL, e o serviço aplica `maxDistance` em memória. Assim a menor distância existe mesmo acima do limite, sem segunda consulta. `KnowledgeResult` ganha `lookup: { limit: number; nearest: number | null; empty: 'ABOVE_LIMIT' | 'NONE_INDEXED' | 'FAILED' | 'NO_TEXT' | null }`. `nearest` é nulo sem nenhum trecho válido; `NONE_INDEXED` é esse caso. A consulta continua filtrando tenant, agente e validade; o índice HNSW com `strict_order` segue valendo (o `ORDER BY distance LIMIT k` já o usa).

**D4. Gravação no rastro.**
Coluna nova `engine_response_trace.knowledge_lookup` (`jsonb`, nula), sem cifra: guarda só números e o motivo, nunca texto de cliente ou treinamento. `buildTraceBlobs` ganha o objeto; o motor passa `found.lookup`. Resposta antiga tem a coluna nula.

**D5. Leitura.**
`ResponseTraceView` ganha `lookup: KnowledgeLookupView | null` (mesmos campos de D3, em ambas as visões: portal e backoffice, pois não tem conteúdo). A coluna é lida sempre; valor ausente ou fora do formato vira `null`.

**D6. Layout da janela.**
- `Modal` aceita `size="wide"` (largura de leitura, `max-w-4xl`: os blocos de argumentos e retorno pedem largura); a janela do rastro o usa.
- Topo: cartão de resumo com contagens (treinamentos e ações) e, se não houve treinamento, a frase do motivo (`ABOVE_LIMIT`: "Nada na base ficou próximo o bastante (mais próximo: X%, mínimo: Y%)"; `NONE_INDEXED`; `FAILED`; `NO_TEXT`).
- Seções: Treinamentos usados, Ações executadas e, só com `showPrompt`, Prompt enviado (recolhido).
- Blocos longos: já rolam (`max-h-60`); ganham botão "Copiar" (`navigator.clipboard`, com confirmação curta e sem falhar se a área de transferência for negada).
- Mantém o contrato do `showPrompt` e o `TraceLabels` por idioma.

**Pergunta em aberto:** o que mais incomoda no layout atual (largura, ordem, densidade, o bloco do prompt)? O design acima cobre largura, hierarquia e cópia; ajustes finos podem vir depois de ver no staging.

## Risks / Trade-offs

- **Contexto pode piorar um caso:** uma pergunta curta que já era autossuficiente ("Vocês parcelam?") ganha o texto do agente e muda o vetor. Mitigação: o contexto só entra até 60 caracteres e o rastro passa a mostrar a proximidade, permitindo ajustar os números com dados.
- **Mais linhas lidas pelo índice sem filtro de distância:** a consulta lê só `limit` linhas (4), igual a antes; a diferença é filtrar depois.
- **Dado sensível:** a coluna nova não tem texto; o contexto do agente vai só ao OpenRouter de embeddings, como a mensagem do cliente já vai, e não é gravado nem logado.
- **Respostas antigas** ficam sem o motivo; a tela omite essa linha.
