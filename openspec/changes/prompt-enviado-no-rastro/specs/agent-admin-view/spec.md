## ADDED Requirements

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
