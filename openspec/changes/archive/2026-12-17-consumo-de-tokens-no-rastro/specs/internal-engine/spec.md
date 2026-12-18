## ADDED Requirements

### Requirement: Consumo da resposta legível junto do rastro, só no backoffice
O consumo medido de cada resposta do motor interno (tokens de entrada, de saída e de embedding da busca, custo estimado, custo reportado pelo OpenRouter e modelo) MUST poder ser lido junto do rastro da resposta, usando o registro de uso já gravado, pela mesma chave de mensagem. A leitura MUST filtrar por tenant e agente. O consumo MUST ser entregue somente ao backoffice, depois da auditoria de leitura de conversas, e MUST NOT ser entregue ao portal do cliente. Resposta sem registro de uso (anterior ao recurso, de teste ou ainda não gravado) MUST ser lida normalmente, com o consumo ausente.

#### Scenario: Resposta com uso gravado
- **WHEN** o operador abre o rastro de uma resposta de conversa real cujo uso já foi gravado
- **THEN** a resposta do backoffice traz os tokens, os custos e o modelo daquela resposta

#### Scenario: Portal do cliente
- **WHEN** o administrador do portal abre o rastro da mesma resposta
- **THEN** a resposta não traz nenhum dado de tokens, custo ou modelo

#### Scenario: Uso ainda não gravado
- **WHEN** o rastro é aberto antes de o worker gravar o uso da resposta
- **THEN** o rastro é entregue normalmente e o consumo vem ausente

#### Scenario: Isolamento
- **WHEN** a mensagem pedida não pertence ao agente e ao tenant informados
- **THEN** a resposta é 404 e nenhum consumo é lido
