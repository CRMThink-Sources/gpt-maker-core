# agent-admin-view Specification

## Purpose

Permite ao operador do backoffice consultar, sem alterar nada, como o agente de um cliente está preenchido e quanto ele consome e rende, com rastro de quem leu o conteúdo.

## Requirements

### Requirement: Ficha do agente no backoffice
O sistema MUST oferecer a qualquer operador autenticado do backoffice uma página somente leitura do agente de um tenant, aberta a partir da lista de agentes do tenant. A ficha MUST mostrar nome, tipo, motor, modelo, status e motivo de inatividade, comportamento, perfil (cargo, site e descrição), horário de funcionamento com mensagem e transferência fora do horário, e as demais configurações. A página MUST NOT oferecer nenhuma ação que altere o agente. Agente inexistente, removido ou de outro tenant MUST responder como não encontrado.

#### Scenario: Abrir a ficha
- **WHEN** um operador abre um agente pela lista de agentes do tenant
- **THEN** a página mostra a configuração do agente sem nenhum controle de edição

#### Scenario: Agente de outro tenant
- **WHEN** a ficha é pedida com um agente que não pertence ao tenant da rota
- **THEN** a resposta é "não encontrado" e nenhum dado do agente é exposto

#### Scenario: Agente sem espelho no GPTMaker
- **WHEN** o agente é de motor interno
- **THEN** a ficha é exibida normalmente, sem link para o GPTMaker

### Requirement: Conteúdo treinado do agente
A ficha MUST listar os treinamentos do agente (tipo, estado, tags e expiração), suas intenções e suas funções. O texto integral de documentos MUST NOT ser devolvido. Treinamentos removidos MUST NOT aparecer.

#### Scenario: Listar o que o agente aprendeu
- **WHEN** o operador abre a aba de conteúdo treinado
- **THEN** vê cada treinamento com tipo, estado, tags e expiração, e as intenções e funções do agente

#### Scenario: Documento extenso
- **WHEN** o agente tem um treinamento de documento
- **THEN** a aba mostra o nome e o tipo do documento, sem o texto extraído

### Requirement: Auditoria da leitura do conteúdo
Cada abertura da ficha com o conteúdo do agente MUST gravar na auditoria do backoffice a ação `agent.view`, com o operador, o tenant e o agente, sem copiar o conteúdo lido. Se a auditoria não puder ser gravada, o sistema MUST NOT entregar a ficha. A tela de Auditoria MUST exibir a ação com rótulo legível.

#### Scenario: Leitura registrada
- **WHEN** um operador abre a ficha de um agente
- **THEN** a auditoria passa a conter um registro `agent.view` com esse operador, tenant e agente

#### Scenario: Falha ao auditar
- **WHEN** a gravação da auditoria falha na abertura da ficha
- **THEN** a resposta é um erro e nenhum conteúdo do agente é entregue

#### Scenario: Consulta de uso não audita
- **WHEN** o operador consulta apenas o uso e custo do agente
- **THEN** nenhum registro `agent.view` é criado, porque a resposta não traz conteúdo do cliente

### Requirement: Uso, custo e margem do agente
O sistema MUST mostrar, para um período escolhido, por dia e em total: respostas, tokens de entrada e de saída, custo estimado (USD e BRL), créditos debitados e margem (valor dos créditos debitados menos o custo estimado, pelo câmbio e valor do crédito vigentes). Conversas reais e testes do agente MUST ser separados. Para agente cujo motor não mede uso (GPTMaker), o sistema MUST informar que não há medição em vez de exibir zeros.

#### Scenario: Margem de agente interno
- **WHEN** o operador consulta o uso de um agente interno que respondeu mensagens no período
- **THEN** vê por dia as respostas, os tokens, o custo estimado, os créditos debitados e a margem

#### Scenario: Teste separado de conversa real
- **WHEN** o agente teve respostas de teste e de conversa real no período
- **THEN** os dois grupos aparecem separados e a margem considera só a conversa real

#### Scenario: Agente do GPTMaker
- **WHEN** o operador consulta o uso de um agente do motor GPTMaker
- **THEN** a aba informa que não há medição para esse motor

#### Scenario: Período sem uso
- **WHEN** o agente não respondeu nada no período
- **THEN** a aba mostra o período vazio, não um erro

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

### Requirement: Conversas do agente no backoffice
A ficha do agente no backoffice MUST ter uma aba somente leitura com as conversas reais do agente de motor interno, com o mesmo conteúdo que o portal mostra ao cliente: a lista paginada de diálogos (nome do contato, identificador, data da última mensagem e número de mensagens), as mensagens de um diálogo e, em cada resposta do agente, a janela do rastro com os treinamentos usados e as ações com argumentos e retorno. Esta aba é a única parte do backoffice que MAY mostrar o texto das mensagens e o retorno bruto das ferramentas. A aba MUST NOT oferecer ação que altere algo. Agente de outro tenant, inexistente ou removido MUST responder como não encontrado. Para agente do motor GPTMaker, a aba MUST informar que as conversas não são guardadas por este sistema.

#### Scenario: Diagnosticar uma resposta
- **WHEN** o operador abre um diálogo de um agente interno e a janela de uma resposta em que o agente registrou a qualificação no Bitrix24
- **THEN** vê as mensagens, a ferramenta chamada, os argumentos e o retorno do Bitrix24, inclusive o identificador do comentário criado

#### Scenario: Lista sem texto de mensagens
- **WHEN** o operador abre a lista de conversas do agente
- **THEN** vê nome do contato, identificador, data da última mensagem e número de mensagens, sem texto de mensagens

#### Scenario: Agente de outro tenant
- **WHEN** as conversas são pedidas com um agente que não pertence ao tenant da rota
- **THEN** a resposta é "não encontrado" e nenhum dado é exposto

#### Scenario: Agente do GPTMaker
- **WHEN** o operador abre a aba de um agente do motor GPTMaker
- **THEN** a aba informa que as conversas não são guardadas por este sistema

#### Scenario: Aba de chamadas continua sem conteúdo
- **WHEN** o operador abre a aba de chamadas de ferramenta
- **THEN** ela continua mostrando só metadados, sem argumentos, retorno nem texto de conversa

### Requirement: Auditoria da leitura das conversas
Toda requisição do backoffice que entregar conteúdo de conversa (a lista de diálogos, que traz o nome do contato, as mensagens de um diálogo ou o rastro de uma resposta) MUST gravar na auditoria a ação `agent.chats.view`, com o operador, o tenant, o agente e, conforme o caso, o identificador do diálogo e a mensagem, sem copiar nenhum nome nem texto lido, ANTES de entregar o conteúdo. Se a auditoria não puder ser gravada, o sistema MUST NOT entregar o conteúdo e MUST responder com indisponibilidade. A tela de Auditoria MUST exibir a ação com rótulo legível.

#### Scenario: Leitura registrada
- **WHEN** um operador abre um diálogo de um agente
- **THEN** a auditoria passa a conter um `agent.chats.view` com esse operador, tenant, agente e diálogo, sem o texto da conversa

#### Scenario: Rastro registrado
- **WHEN** o operador abre a janela do rastro de uma resposta
- **THEN** a auditoria passa a conter um `agent.chats.view` que identifica o diálogo e a mensagem, sem os argumentos nem o retorno lidos

#### Scenario: Lista registrada
- **WHEN** o operador abre a lista de conversas do agente
- **THEN** a auditoria passa a conter um `agent.chats.view` com esse operador, tenant e agente, sem os nomes dos contatos

#### Scenario: Falha ao auditar
- **WHEN** a gravação da auditoria falha ao abrir a lista, o diálogo ou o rastro
- **THEN** a resposta é um erro de indisponibilidade e nenhum nome, mensagem nem rastro é entregue

### Requirement: Prompt enviado visível só no backoffice
O backoffice MUST mostrar, na aba de conversas do agente de motor interno e para cada resposta com rastro, o prompt enviado ao modelo (prompt de sistema, modelo, limite de saída, tamanho do histórico e ferramentas oferecidas), num bloco recolhido por padrão. A leitura MUST seguir a auditoria de conversas existente (`agent.chats.view` gravada antes de responder, com falha de gravação virando 503 e a auditoria guardando só ids). O portal do cliente MUST NOT receber nem exibir o prompt. Resposta sem prompt gravado (anterior ao recurso ou já apagada pela retenção) MUST ser explicada na tela, sem mostrar um prompt vazio.

#### Scenario: Operador abre o prompt de uma resposta
- **WHEN** o operador abre o rastro de uma resposta que tem o prompt gravado
- **THEN** a leitura é auditada e a tela mostra o bloco "Prompt enviado" recolhido, que ao abrir exibe o prompt de sistema, o modelo, o limite de saída, o tamanho do histórico e as ferramentas

#### Scenario: Auditoria não gravada
- **WHEN** a gravação da auditoria de leitura falha
- **THEN** a leitura do rastro responde 503 e nenhum conteúdo é exposto

#### Scenario: Prompt truncado
- **WHEN** o prompt gravado foi cortado no limite
- **THEN** a tela indica que o texto está truncado

#### Scenario: Resposta anterior ao recurso
- **WHEN** o operador abre o rastro de uma resposta sem prompt gravado
- **THEN** a tela explica que o prompt só é guardado nas respostas posteriores ao recurso e que pode já ter sido apagado pela retenção

#### Scenario: Portal do cliente
- **WHEN** o administrador do portal abre o rastro de uma resposta do próprio agente
- **THEN** a resposta não traz o prompt enviado e a tela não mostra o bloco

#### Scenario: Agente de outro tenant
- **WHEN** o operador pede o rastro de uma mensagem que não pertence ao agente e ao tenant informados
- **THEN** responde 404 e nada é lido

### Requirement: Janela do rastro com resumo e motivo da busca vazia
A janela do rastro de uma resposta (portal e backoffice) MUST abrir com um resumo: quantos treinamentos foram usados, quantas ações foram executadas e, quando nenhum treinamento foi usado, o motivo em linguagem simples (a pergunta não se parece com nada na base, com a menor distância encontrada e o limite; o agente não tem base indexada; a busca falhou; não havia texto para buscar). O resumo MUST NOT mostrar texto de cliente nem de treinamento além do que as seções já mostram. Respostas sem o resultado da busca (anteriores ao recurso) MUST abrir sem o motivo, sem erro.

#### Scenario: Resposta sem treinamento por distância
- **WHEN** o operador ou o administrador abre o rastro de uma resposta cujo trecho mais próximo passou do limite
- **THEN** o resumo diz que nenhum treinamento foi próximo o bastante e mostra a menor proximidade e o limite

#### Scenario: Agente sem base indexada
- **WHEN** o rastro tem o motivo `NONE_INDEXED`
- **THEN** o resumo diz que o agente ainda não tem treinamento indexado

#### Scenario: Resposta anterior ao recurso
- **WHEN** o rastro não tem o resultado da busca
- **THEN** o resumo mostra só as contagens, sem motivo

### Requirement: Layout da janela do rastro
A janela do rastro MUST usar uma largura maior que a de um modal comum, organizar o conteúdo em seções (resumo, treinamentos usados, ações executadas e, só no backoffice, prompt enviado), manter o prompt recolhido por padrão e permitir copiar os blocos longos (prompt, argumentos, retorno). Blocos longos MUST rolar dentro da própria seção, sem rolar a janela inteira. O prompt enviado MUST continuar visível somente no backoffice.

#### Scenario: Copiar um bloco
- **WHEN** o usuário aciona "Copiar" num bloco de argumentos, retorno ou prompt
- **THEN** o texto do bloco vai para a área de transferência e a tela confirma

#### Scenario: Bloco longo
- **WHEN** um retorno de ferramenta tem muitas linhas
- **THEN** o bloco rola sozinho e o restante da janela continua parado

#### Scenario: Portal do cliente
- **WHEN** o administrador do portal abre o rastro
- **THEN** a janela mostra resumo, treinamentos e ações, sem a seção de prompt

### Requirement: Consumo da resposta visível só no backoffice
A janela do rastro no backoffice MUST mostrar, para cada resposta com uso gravado, uma seção "Consumo" com os tokens de entrada, de saída e de embedding, o custo estimado em USD, o custo reportado pelo OpenRouter (quando houver) e o modelo. Quando não houver uso gravado, a janela MUST explicar que o consumo não está disponível (resposta anterior ao recurso, teste do agente ou uso ainda não registrado), sem mostrar números vazios. A seção MUST ser ligada explicitamente pelo backoffice e MUST NOT ser inferida pela presença do dado. O portal do cliente MUST NOT mostrar a seção.

#### Scenario: Operador vê o consumo
- **WHEN** o operador abre o rastro de uma resposta com uso gravado
- **THEN** a seção "Consumo" mostra os tokens de entrada, saída e embedding, o custo estimado, o custo reportado e o modelo

#### Scenario: Custo reportado ausente
- **WHEN** o OpenRouter não informou custo para a resposta
- **THEN** a seção mostra só o custo estimado, sem o campo do reportado

#### Scenario: Consumo indisponível
- **WHEN** a resposta não tem uso gravado
- **THEN** a seção explica que o consumo não está disponível em vez de mostrar zeros

#### Scenario: Portal do cliente
- **WHEN** o administrador do portal abre o rastro
- **THEN** a janela não mostra a seção "Consumo", mesmo que a resposta traga o campo

#### Scenario: Auditoria não gravada
- **WHEN** a auditoria de leitura de conversas falha
- **THEN** a leitura responde 503 e nenhum consumo é exposto

### Requirement: Custo e margem das análises de resposta
O uso do agente no backoffice MUST incluir um bloco `analyses` com, por dia de Brasília e no total do período, a quantidade de análises por IA de respostas do agente, quantas foram parciais e quantas tiveram a entrada cortada, os tokens, o custo em dólar e em reais informado pelo provedor, os créditos efetivamente debitados no razão (`ref_type = 'response_analysis'`) e seu valor em reais, a margem (valor dos créditos menos o custo em reais) e o custo médio por análise. O custo MUST somar só análises com custo informado; as demais MUST ser contadas em `withoutCost`, sem estimativa. As taxas MUST ser as mesmas do uso das respostas (câmbio e valor do crédito vigentes). Os totais e a margem das respostas MUST NOT incluir as análises. Para agente cujo motor não mede uso, o bloco MUST vir zerado. A leitura MUST ser somente leitura, restrita ao tenant e ao agente da rota, sem texto de conversa e sem auditoria nova.

#### Scenario: Período com análises
- **WHEN** o operador abre o uso de um agente interno que teve 3 análises no período, cada uma debitando 5 créditos e com custo informado
- **THEN** `analyses.totals` mostra 3 análises, 15 créditos com o valor em reais, o custo somado em dólar e reais, a margem e o custo médio

#### Scenario: Análise sem custo informado
- **WHEN** uma das análises do período não tem custo informado pelo provedor
- **THEN** ela entra na contagem e em `withoutCost`, fica fora da soma do custo, e a tela avisa que o total é parcial

#### Scenario: Respostas não são afetadas
- **WHEN** o agente teve respostas e análises no mesmo período
- **THEN** `totals` e a margem das respostas são os mesmos que seriam sem as análises

#### Scenario: Débito ainda não lançado
- **WHEN** uma análise está gravada, mas o razão não tem o débito dela
- **THEN** ela conta como análise e como custo, mas não rende crédito nem entra na margem

#### Scenario: Agente sem uso medido ou de outro tenant
- **WHEN** o agente é do GPTMaker ou pertence a outro tenant
- **THEN** o bloco vem zerado no primeiro caso e a rota responde 404 no segundo, como o uso atual
