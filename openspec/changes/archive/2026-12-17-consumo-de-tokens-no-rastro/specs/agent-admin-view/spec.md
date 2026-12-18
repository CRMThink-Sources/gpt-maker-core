## ADDED Requirements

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
