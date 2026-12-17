## Why

Quando o atendente de motor interno responde de um jeito inesperado (não chamou o CRM, falou de preço, transferiu cedo, deixou de usar um treinamento), o cliente do portal já consegue abrir "Ver o que o atendente usou" e ver o prompt, os trechos de treinamento e as ferramentas. Mas descobrir o porquê continua exigindo que ele cruze tudo sozinho: se faltou treinamento, se o trecho certo existia e não foi encontrado, se uma instrução é ambígua ou se o modelo a ignorou. Na análise manual de 10/12/2026 (consulta ao CRM não chamada, transferência "do nada") cada causa estava num ponto diferente. Uma análise por IA sobre a evidência já gravada responde isso na própria aba de conversas e devolve sugestões de ajuste.

## What Changes

- **Botão "Analisar com IA"** na janela do rastro de cada resposta do agente (portal). O cliente pode escrever o que esperava que o agente fizesse ("devia ter consultado o CRM", "não devia falar de preço"); sem isso, a IA avalia sozinha.
- **Análise pelo OpenRouter** (não pelo Vibecode), com um modelo próprio da análise (`RESPONSE_ANALYSIS_MODEL`): recebe as instruções do agente, a mensagem do cliente, a resposta dada, o histórico da sessão, os trechos de treinamento usados com a proximidade de cada um, as ferramentas chamadas (nome, argumentos, retorno) e a expectativa do cliente.
- **Diagnóstico estruturado:** um veredito (`ok`, `problema`, `inconclusivo`), um resumo e uma lista de achados, cada um com categoria fixa (base sem o assunto, trecho existente não encontrado, instrução ambígua, instruções em conflito, ferramenta não chamada, ferramenta mal usada, modelo ignorou a instrução, outro), a evidência citada e **uma sugestão em texto**. Somente sugestões: nada é aplicado, salvo ou publicado pela análise.
- **Consome créditos do pacote:** valor fixo por análise (`RESPONSE_ANALYSIS_CREDITS`, `0` desliga a cobrança), conferido antes de chamar a IA, debitado depois de uma saída válida, idempotente e sem débito em falha. O custo aparece no botão antes de confirmar.
- **Resultado guardado:** a análise fica gravada, cifrada, e é reaberta sem nova cobrança; repetir a mesma pergunta (mesma resposta e mesma expectativa) devolve a guardada. Retenção igual à do histórico.
- Só o portal, com a permissão de gerenciar o agente; limites por cliente e globais; resultados e entradas tratados como dado, nunca como instrução para o analisador.

## Capabilities

### New Capabilities
- `agent-response-analysis`: análise por IA de uma resposta do agente de motor interno a partir do rastro gravado, com diagnóstico por categoria, sugestões em texto, cobrança em créditos do pacote e resultado guardado.

### Modified Capabilities
<!-- nenhuma: o rastro e as conversas não mudam; a análise só os lê -->

## Impact

- Banco: tabela nova `response_analysis` (migration), com o resultado cifrado.
- Backend: módulo novo `response-analysis` (serviço, repositório, controller do portal), leitura do rastro e do histórico por `chats`/`engine`, `OpenRouterChatClient` (já existe) com uma chamada sem ferramentas, `LedgerService` e `BalanceReader` para o crédito, `config/env.ts` (modelo, preço, limites).
- Contratos: tipos da análise (`ResponseAnalysisView`, categorias, pedido) em `@gptmaker/contracts`.
- Frontend (portal): botão, formulário de expectativa, tela de resultado na janela do rastro, aviso de custo, i18n pt-BR/en/es.
- Privacidade: o texto da conversa vai ao OpenRouter, o mesmo provedor que o agente já usa nessas respostas; o portal avisa antes de enviar.
