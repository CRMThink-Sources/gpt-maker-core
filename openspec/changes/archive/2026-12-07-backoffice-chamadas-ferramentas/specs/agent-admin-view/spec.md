## ADDED Requirements

### Requirement: Chamadas de ferramenta do agente
A ficha do agente no backoffice MUST ter uma aba somente leitura com as chamadas de ferramenta do agente de motor interno. A aba MUST mostrar, para o período escolhido, um resumo por origem (Bitrix24, API do cliente, CRM, desconhecida) e resultado, e a lista das chamadas mais recentes com data, origem, nome da ferramenta, resultado, duração, origem da conversa (real ou teste) e chave da mensagem. MUST ser possível filtrar por origem da ferramenta, resultado, origem da conversa e período, e a lista MUST ser paginada. A resposta MUST informar o prazo de guarda dos registros, e a aba MUST avisar quando o período começa antes dele. A aba MUST NOT mostrar argumentos, retorno, texto de conversa nem dados do cliente final, e MUST NOT oferecer ação que altere algo. Agente de outro tenant, inexistente ou removido MUST responder como não encontrado. Para agente do motor GPTMaker, a aba MUST informar que não há registro de ferramentas para esse motor, em vez de exibir uma lista vazia.

#### Scenario: Conferir se o agente chamou a ferramenta
- **WHEN** o operador abre a aba de um agente interno que registrou uma qualificação no Bitrix24 numa conversa real
- **THEN** vê a chamada com origem Bitrix24, resultado de sucesso, duração e data, sem o conteúdo da conversa

#### Scenario: Filtrar falhas
- **WHEN** o operador filtra por resultado de falha no período
- **THEN** a lista e o resumo mostram só as chamadas que falharam

#### Scenario: Conversa real separada do teste
- **WHEN** o agente teve chamadas em teste e em conversa real
- **THEN** cada chamada indica sua origem e o operador pode filtrar por ela

#### Scenario: Agente de outro tenant
- **WHEN** as chamadas são pedidas com um agente que não pertence ao tenant da rota
- **THEN** a resposta é "não encontrado" e nenhum dado é exposto

#### Scenario: Agente do GPTMaker
- **WHEN** o operador abre a aba de um agente do motor GPTMaker
- **THEN** a aba informa que não há registro de ferramentas para esse motor

#### Scenario: Período além da retenção
- **WHEN** o período escolhido começa antes do prazo em que os registros são guardados
- **THEN** a aba mostra o prazo de guarda e avisa que o que veio antes dele não aparece, para não parecer "sem chamadas"

#### Scenario: Período sem chamadas
- **WHEN** o agente não executou nenhuma ferramenta no período
- **THEN** a aba mostra o período vazio, não um erro

### Requirement: Consulta das chamadas não audita
A consulta das chamadas de ferramenta MUST NOT gravar `agent.view`, pois a resposta não traz conteúdo do cliente, como já ocorre com a consulta de uso e custo. O nome da ferramenta é o texto que o próprio cliente deu à intenção (ou o nome fixo de uma ferramenta de CRM) e MUST ser o único texto livre exibido.

#### Scenario: Abrir a aba de chamadas
- **WHEN** o operador consulta as chamadas de ferramenta de um agente
- **THEN** nenhum registro `agent.view` é criado
