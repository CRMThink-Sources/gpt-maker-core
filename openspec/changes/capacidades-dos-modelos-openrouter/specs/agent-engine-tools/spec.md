# Spec Delta

## ADDED Requirements

### Requirement: Recusar modelo sem ferramentas em agente com intenções ativas
Um modelo gravado como não suportando ferramentas MUST NOT ser atribuído a um agente que tenha intenção ativa, seja na edição, na criação ou na migração de agentes por remoção de modelo. A recusa MUST informar o motivo e quantas intenções ativas o agente tem. Capacidade desconhecida (modelo do GPTMaker ou modelo interno sem capacidades gravadas) MUST NOT causar recusa. Na remoção de um modelo, o agente que seria migrado para um substituto sem ferramentas e tem intenção ativa MUST impedir a remoção, listando os agentes afetados, sem migrar nenhum.

#### Scenario: Troca recusada
- **WHEN** o cliente troca o modelo de um agente com duas intenções ativas para um modelo sem ferramentas
- **THEN** o sistema recusa, informa que há duas intenções ativas e o agente permanece com o modelo anterior

#### Scenario: Agente sem intenções ativas
- **WHEN** o agente não tem intenção ativa e o cliente troca para um modelo sem ferramentas
- **THEN** o sistema aceita

#### Scenario: Capacidade desconhecida
- **WHEN** o cliente troca para um modelo cujas capacidades não são conhecidas
- **THEN** o sistema aceita, mesmo com intenções ativas

#### Scenario: Remoção de modelo
- **WHEN** o operador remove um modelo e o substituto escolhido não suporta ferramentas, havendo agentes migrados com intenção ativa
- **THEN** o sistema recusa a remoção, lista os agentes afetados e não migra nenhum

### Requirement: Recusar intenção ativa em agente cujo modelo não suporta ferramentas
O sistema MUST recusar criar uma intenção ativa, ou ativar uma existente, em agente cujo modelo está gravado como não suportando ferramentas, informando que o modelo atual não executa intenções. Criar ou editar uma intenção inativa MUST continuar permitido.

#### Scenario: Criar intenção
- **WHEN** o cliente cria uma intenção ativa num agente cujo modelo não suporta ferramentas
- **THEN** o sistema recusa com a explicação de que o modelo não executa intenções

#### Scenario: Ativar intenção
- **WHEN** o cliente ativa uma intenção inativa num agente cujo modelo não suporta ferramentas
- **THEN** o sistema recusa e a intenção permanece inativa

#### Scenario: Intenção inativa
- **WHEN** o cliente cria ou edita uma intenção inativa nesse agente
- **THEN** o sistema aceita

### Requirement: Avisar quando o modelo do agente não executa intenções
Quando um agente tem intenção ativa e o modelo atual está gravado como não suportando ferramentas (situação possível por atualização das capacidades ou por dados anteriores), o sistema MUST avisar no portal do cliente, na tela do agente, e no backoffice, na visão do agente do portal, que as intenções não serão executadas, indicando quantas são. O aviso MUST desaparecer quando o modelo for trocado ou as intenções forem desativadas. O sistema MUST NOT avisar por capacidade desconhecida nem em agente do GPTMaker.

#### Scenario: Aviso no portal
- **WHEN** o cliente abre um agente com intenção ativa cujo modelo não suporta ferramentas
- **THEN** a tela mostra o aviso de que as intenções não serão executadas e quantas são

#### Scenario: Aviso no backoffice
- **WHEN** o operador abre a visão desse agente no backoffice
- **THEN** a visão mostra o mesmo aviso

#### Scenario: Aviso some
- **WHEN** o cliente troca o modelo para um que suporta ferramentas
- **THEN** o aviso deixa de aparecer

#### Scenario: Sem aviso
- **WHEN** o agente é do GPTMaker ou o modelo tem capacidades desconhecidas
- **THEN** nenhum aviso é exibido
