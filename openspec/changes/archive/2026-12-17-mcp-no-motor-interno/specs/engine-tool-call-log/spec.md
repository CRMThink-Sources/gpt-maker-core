# engine-tool-call-log Specification

## MODIFIED Requirements

### Requirement: Registro de cada ferramenta executada
O sistema MUST gravar um registro para cada ferramenta que o motor interno executar ao responder, inclusive as que terminam em falha, tempo esgotado, argumento inválido ou ferramenta inexistente. O registro MUST conter o tenant, o agente, a origem da ferramenta (Bitrix24, API do cliente, CRM, MCP ou desconhecida), o nome da ferramenta, o resultado, a duração, a origem da conversa (conversa real ou teste do agente), a chave da mensagem e a data. O nome só MUST ser gravado quando a ferramenta existe (uma intenção ativa do agente, uma ferramenta MCP ativa do agente ou uma ferramenta de CRM); o nome que o modelo inventou MUST NOT ser gravado, pois pode conter texto do cliente final.

#### Scenario: Ferramenta executada com sucesso
- **WHEN** o agente chama uma intenção do Bitrix24 e ela termina bem
- **THEN** existe um registro do agente com origem Bitrix24, resultado de sucesso, a duração e a chave da mensagem

#### Scenario: Ferramenta MCP executada
- **WHEN** o agente chama uma ferramenta MCP e ela termina bem
- **THEN** existe um registro com origem MCP, o nome da ferramenta, resultado de sucesso e a duração, sem a URL da conexão

#### Scenario: Ferramenta com falha
- **WHEN** a ferramenta falha ou estoura o tempo
- **THEN** o registro existe com o resultado correspondente, e o modelo segue recebendo o texto de indisponibilidade de sempre

#### Scenario: Ferramenta inexistente
- **WHEN** o modelo chama um nome que não é de nenhuma ferramenta oferecida ao agente
- **THEN** o registro tem origem desconhecida e resultado de ferramenta não encontrada, sem o nome que o modelo escreveu

#### Scenario: Conversa de teste
- **WHEN** a chamada acontece no teste do agente
- **THEN** o registro traz a origem de teste, separada da conversa real
