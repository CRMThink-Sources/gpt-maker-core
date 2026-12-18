# Spec Delta

## ADDED Requirements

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
