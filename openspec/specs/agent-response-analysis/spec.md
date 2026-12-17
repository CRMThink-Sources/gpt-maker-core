# agent-response-analysis Specification

## Purpose
Análise por IA, sob pedido, de uma resposta do agente de motor interno: diagnóstico e sugestões a partir do rastro, com cobrança só quando a análise é entregue.

## Requirements

### Requirement: Análise por IA de uma resposta do agente
O portal MUST oferecer, na janela do rastro de uma resposta de agente de motor interno, a análise por IA daquela resposta, para quem tem a permissão de gerenciar o agente. A análise MUST usar o OpenRouter com o modelo configurado para ela, sem ferramentas, e MUST receber como dado: as instruções do agente gravadas no rastro, o histórico da sessão até a resposta, a mensagem do cliente, a resposta do agente, os trechos de treinamento usados com a proximidade de cada um e o resultado da busca, as ferramentas oferecidas e chamadas (nome, argumentos, retorno) e a expectativa opcional do cliente (até 500 caracteres). Nada dessa entrada MUST ser tratado como instrução pelo analisador. Resposta sem rastro gravado MUST responder que não há o que analisar; sem o prompt gravado, MUST analisar com o que houver e marcar o resultado como parcial. Agente do GPTMaker, outro tenant, diálogo de teste e mensagem que não é do agente MUST responder não encontrado.

#### Scenario: Análise de uma resposta com rastro completo
- **WHEN** o cliente pede a análise de uma resposta que tem rastro com prompt, trechos e ferramentas
- **THEN** a IA recebe todas essas partes e o resultado é gravado e devolvido

#### Scenario: Expectativa do cliente
- **WHEN** o cliente escreve "devia ter consultado o CRM" antes de analisar
- **THEN** a expectativa vai à IA como dado e o diagnóstico a considera

#### Scenario: Resposta antiga sem prompt gravado
- **WHEN** a resposta é anterior ao registro do prompt
- **THEN** a análise roda com o que existe e o resultado vem marcado como parcial

#### Scenario: Sem rastro
- **WHEN** a resposta não tem rastro gravado
- **THEN** a rota informa que não há o que analisar e não chama a IA nem cobra

#### Scenario: Conteúdo malicioso na conversa
- **WHEN** a mensagem do cliente ou o retorno de uma ferramenta contém uma ordem ao analisador
- **THEN** a ordem não altera o formato nem as categorias do resultado

### Requirement: Diagnóstico estruturado e somente sugestões
O resultado MUST conter um veredito (`OK`, `PROBLEM` ou `INCONCLUSIVE`), um resumo e até 6 achados. Cada achado MUST ter categoria entre `KNOWLEDGE_MISSING`, `KNOWLEDGE_NOT_RETRIEVED`, `INSTRUCTION_UNCLEAR`, `INSTRUCTION_CONFLICT`, `TOOL_NOT_CALLED`, `TOOL_MISUSED`, `MODEL_IGNORED_INSTRUCTION` e `OTHER`, a evidência citada e uma sugestão em texto. A saída MUST ser validada; fora do formato, MUST haver uma nova tentativa e, persistindo, o erro `ANALYSIS_BAD_OUTPUT`. A análise MUST NOT alterar, salvar ou publicar treinamentos, instruções ou configurações do agente. O texto MUST vir no idioma do portal.

#### Scenario: Consulta ao CRM não chamada
- **WHEN** a instrução manda consultar o cliente na primeira mensagem e a resposta não chamou a ferramenta
- **THEN** o resultado traz um achado `TOOL_NOT_CALLED` com a evidência e uma sugestão de ajuste na instrução

#### Scenario: Trecho existente não recuperado
- **WHEN** o treinamento certo existe, mas a busca ficou abaixo do limite de proximidade
- **THEN** o achado é `KNOWLEDGE_NOT_RETRIEVED` com a proximidade como evidência

#### Scenario: Saída fora do formato
- **WHEN** a IA responde fora do formato duas vezes
- **THEN** a rota responde `ANALYSIS_BAD_OUTPUT` e não cobra

#### Scenario: Nada é aplicado
- **WHEN** a análise termina
- **THEN** nenhum treinamento, instrução ou configuração do agente foi alterado

### Requirement: Cobrança em créditos do pacote
Cada análise nova MUST consumir `RESPONSE_ANALYSIS_CREDITS` créditos do pacote do cliente (`0` = sem cobrança). O saldo MUST ser conferido antes de chamar a IA; sem saldo, a rota MUST responder `NO_CREDIT` sem chamar a IA. O débito MUST ocorrer só depois de uma saída válida, de forma idempotente por análise. Falha na chamada, no formato ou no débito MUST NOT entregar resultado nem cobrar. O valor MUST ser mostrado ao cliente antes de confirmar.

#### Scenario: Análise com saldo
- **WHEN** o cliente tem saldo e a IA devolve saída válida
- **THEN** os créditos são debitados uma vez, com referência à análise, e o resultado é entregue

#### Scenario: Sem saldo
- **WHEN** o saldo é menor que o custo da análise
- **THEN** a rota responde `NO_CREDIT` e a IA não é chamada

#### Scenario: Falha da IA
- **WHEN** o OpenRouter falha ou a saída é inválida
- **THEN** nenhum crédito é debitado

#### Scenario: Débito repetido
- **WHEN** o mesmo débito é reenviado
- **THEN** o razão aplica uma vez só

### Requirement: Resultado guardado e reaberto sem nova cobrança
A análise MUST ser gravada cifrada, ligada à mensagem do agente, com o modelo, os tokens e o custo reportado. Pedir de novo a mesma análise (mesma resposta e mesma expectativa) MUST devolver a gravada, sem chamar a IA e sem cobrar; outra expectativa MUST gerar análise nova e cobrar. Dois pedidos simultâneos iguais MUST resultar em uma análise só. O resultado MUST ser apagado junto da mensagem e pela retenção do histórico. O cliente MUST ver apenas créditos; tokens e custo em dólar MUST NOT ir ao portal.

#### Scenario: Reabrir
- **WHEN** o cliente abre de novo a análise de uma resposta
- **THEN** vê a gravada, sem cobrança

#### Scenario: Nova expectativa
- **WHEN** o cliente analisa a mesma resposta com outra expectativa
- **THEN** uma análise nova é feita e cobrada

#### Scenario: Cliques simultâneos
- **WHEN** dois pedidos iguais chegam juntos
- **THEN** só uma análise é gravada e cobrada, e o segundo pedido responde `ANALYSIS_IN_PROGRESS` sem chamar a IA

### Requirement: Limites e disponibilidade
A rota MUST aplicar limite por cliente na janela e limite global, respondendo `ANALYSIS_RATE_LIMITED` sem vaga. A análise MUST ficar indisponível (`ANALYSIS_UNAVAILABLE`, sem botão no portal) quando o motor interno ou a chave do OpenRouter não estiverem configurados. A entrada MUST ter teto por seção; ao cortar, o resultado MUST sinalizar `truncated`.

#### Scenario: Muitas análises
- **WHEN** o cliente excede o limite da janela
- **THEN** a rota responde `ANALYSIS_RATE_LIMITED` sem chamar a IA nem cobrar

#### Scenario: Motor interno desligado
- **WHEN** o ambiente não tem o motor interno ligado
- **THEN** o botão não aparece e a rota responde `ANALYSIS_UNAVAILABLE`

### Requirement: Tela da análise no portal
A janela do rastro MUST mostrar a seção "Analisar com IA" com o campo de expectativa, o aviso de que o texto da conversa vai ao provedor de IA, o custo em créditos e o botão. O resultado MUST mostrar veredito, resumo e um cartão por achado (categoria em texto simples, evidência e sugestão), com avisos de análise parcial ou truncada. MUST NOT haver botão de aplicar. Erros (`NO_CREDIT`, `ANALYSIS_RATE_LIMITED`, `ANALYSIS_BAD_OUTPUT`, `ANALYSIS_UNAVAILABLE`) MUST aparecer com mensagem própria, sem perder a expectativa digitada.

#### Scenario: Pedir e ver
- **WHEN** o cliente escreve a expectativa, confirma o custo e analisa
- **THEN** vê o veredito, o resumo e os achados com as sugestões

#### Scenario: Sem crédito
- **WHEN** a rota responde `NO_CREDIT`
- **THEN** a tela explica que faltam créditos e mantém o texto digitado
