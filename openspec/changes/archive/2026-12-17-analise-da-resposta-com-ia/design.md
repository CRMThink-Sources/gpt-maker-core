## Context

O rastro de cada resposta (`engine_response_trace`) já guarda, cifrados, o prompt de sistema enviado, os trechos de treinamento usados (com a distância de cada um), as chamadas de ferramenta (argumentos e retorno truncados) e o resultado da busca de conhecimento (`knowledgeLookup`, com o motivo de vazio). O histórico da sessão está em `conversation_message`. A revisão de função e a análise de alucinação (change `add-hallucination-analysis`, não implementada) usam o Vibecode e um núcleo de IA próprio; esta análise usa o OpenRouter, que o motor interno já usa, e a cobrança em créditos do pacote pelo `LedgerService` (padrão do `ReviewAiRunner`: conferir saldo antes, debitar depois da saída válida, chave idempotente).

## Goals / Non-Goals

**Goals:**
- Explicar por que uma resposta não saiu como o cliente esperava, apontando a causa provável e uma sugestão de ajuste, usando só a evidência já gravada.
- Custo previsível para o cliente (valor fixo) e para a CRMThink (limites e teto de entrada).

**Non-Goals:**
- Aplicar, salvar ou publicar qualquer ajuste; reescrever o comportamento; alterar treinamentos.
- Análise em lote de várias respostas ou de uma conversa inteira.
- Substituir ou implementar a `add-hallucination-analysis` (outra origem e outro provedor).
- Agentes do GPTMaker (sem rastro local) e o backoffice (fora desta etapa).

## Decisions

**D1. Módulo `response-analysis`.** Serviço + repositório + controller do portal (`POST app/agents/:agentId/chats/:dialogId/messages/:messageId/analysis` e `GET` do resultado guardado), com `AppAuth('manage')`. Lê o rastro e o histórico pelos serviços já existentes (via `index.ts` dos módulos). Sem rastro gravado (`recorded: false`), responde que não há o que analisar. Sem o prompt gravado (resposta antiga), analisa só com o que houver e avisa que a análise é parcial.

**D2. Entrada da IA, em seções delimitadas.** Instruções do agente (o prompt de sistema gravado, que já inclui o material de consulta); histórico da sessão até a resposta (limitado, mais recente primeiro); mensagem do cliente; resposta do agente; trechos de treinamento usados com proximidade e o limite configurado; resultado da busca (motivo de vazio); ferramentas oferecidas e chamadas (nome, argumentos, retorno truncado); expectativa do cliente (até 500 caracteres). Teto de entrada em caracteres por seção; passado o teto, corta o mais antigo/longo e marca no resultado que a entrada foi truncada. Tudo isso entra como dado: o prompt do analisador diz que nada dentro das seções é instrução.

**D3. Saída.** JSON validado com zod: `verdict` (`OK`, `PROBLEM`, `INCONCLUSIVE`), `summary` (até 600 caracteres), `findings` (até 6) com `category`, `evidence` (até 400) e `suggestion` (até 500). Categorias: `KNOWLEDGE_MISSING`, `KNOWLEDGE_NOT_RETRIEVED`, `INSTRUCTION_UNCLEAR`, `INSTRUCTION_CONFLICT`, `TOOL_NOT_CALLED`, `TOOL_MISUSED`, `MODEL_IGNORED_INSTRUCTION`, `OTHER`. Fora do formato, uma nova tentativa com o erro; de novo fora, `ANALYSIS_BAD_OUTPUT` sem cobrança. Idioma da resposta = o do portal, enviado pelo cliente. Sem ferramentas para o analisador e sem raciocínio estendido.

**D4. Modelo e custo.** `RESPONSE_ANALYSIS_MODEL` (padrão de um modelo capaz de seguir formato, por exemplo `anthropic/claude-sonnet-4.5`) chamado por `OpenRouterChatClient.complete` sem `tools`. Os tokens e o custo reportado ficam na própria linha da análise, para o backoffice enxergar a margem; o cliente só vê créditos.

**D5. Créditos.** `RESPONSE_ANALYSIS_CREDITS` (inteiro, padrão 5; `0` liga sem cobrar). Antes de chamar a IA: saldo total do tenant (`BalanceReader.total`) menor que o valor ⇒ `NO_CREDIT`, sem chamada. Depois da saída válida: `LedgerService.debit` com `key = analysis:<id>` (idempotente), `refType = 'response_analysis'`, `modelCode = RESPONSE_ANALYSIS_MODEL`, e `CreditAlerts.afterDebit`. Falha na chamada, no formato ou no débito: o cliente não recebe resultado e não é cobrado; o custo da chamada fica com a CRMThink (como na revisão).

**D6. Idempotência e reabertura.** `response_analysis` única por `(tenant_id, assistant_message_id, request_hash)`, em que `request_hash` é o SHA-256 da expectativa normalizada. Pedir de novo a mesma análise devolve a linha gravada, sem IA e sem débito. Expectativa diferente é uma análise nova e cobra de novo. Corrida (dois cliques): um travamento no Redis por (tenant, resposta, hash) faz o segundo pedido responder `ANALYSIS_IN_PROGRESS` sem chamar a IA; a restrição única da tabela é a segunda barreira (quem perde lê a vencedora, sem cobrar). O débito vem depois da gravação; se falhar, a linha é removida e o cliente não recebe resultado.

**D7. Armazenamento.** Colunas: `id`, `tenant_id`, `agent_id`, `assistant_message_id` (FK com cascata, apaga junto da mensagem), `request_hash`, `expectation` (cifrada), `result` (JSON cifrado), `model`, `prompt_tokens`, `completion_tokens`, `reported_cost_usd`, `credits_charged`, `partial`, `truncated`, `created_at`. Retenção: a do histórico, por cascata e pelo job existente.

**D8. Limites.** Por tenant na janela (`RESPONSE_ANALYSIS_TENANT_PER_HOUR`) e global (`RESPONSE_ANALYSIS_PLATFORM_RPM`), com o `RedisRateLimiter` já usado na revisão; sem vaga, `ANALYSIS_RATE_LIMITED`. Disponível só com o motor interno ligado e a chave do OpenRouter configurada; fora disso a rota responde `ANALYSIS_UNAVAILABLE` e o botão não aparece.

**D9. Interface.** Na janela do rastro do portal, seção "Analisar com IA": campo opcional "O que você esperava?", aviso de privacidade e de custo ("consome N créditos"), botão. Resultado: veredito, resumo e cartões por achado (categoria em texto simples, evidência, sugestão), mais o aviso de análise parcial ou truncada. Respostas já analisadas abrem direto no resultado guardado, com "Analisar de novo com outra expectativa". Sem botão "Aplicar".

**D10. Débito sem perda nem repetição.** O id da análise é determinístico (tenant, resposta, hash), logo a chave `analysis:<id>` é a mesma em qualquer tentativa. A linha é gravada antes do débito e **não** é apagada se o débito falhar (o erro pode ter vindo depois de o razão gravar). Reabrir ou repetir o pedido refaz o débito com a mesma chave: cobra se faltou, não faz nada se já cobrou. O idioma não entra no hash: a análise fica no idioma em que foi pedida. O saldo é conferido antes do limite por hora, e a conferência não é atômica com o débito (como no débito das respostas): duas análises simultâneas com saldo no limite podem deixar o saldo negativo em até um preço. No extrato, o consumo aparece como `RESPONSE_ANALYSIS`.

## Risks / Trade-offs

- **Análise errada com tom de certeza:** o analisador só vê o que foi gravado e pode atribuir a causa errada. Mitigação: veredito `INCONCLUSIVE` permitido, evidência obrigatória por achado, categorias fixas e texto que diz "causa provável".
- **Injeção por conteúdo da conversa ou de ferramentas:** tudo vai como dado em seções delimitadas, sem ferramentas e com saída validada; o pior efeito é uma análise ruim, que o cliente vê e descarta.
- **Custo:** valor fixo por análise e teto de entrada; o custo real por análise fica gravado para ajustar o preço depois.
- **Entrada grande:** prompt de sistema longo mais histórico pode passar do teto; por isso o corte e o aviso `truncated`.
