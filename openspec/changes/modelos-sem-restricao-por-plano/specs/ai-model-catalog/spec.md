## MODIFIED Requirements

### Requirement: Cadastro de modelos
O sistema MUST manter uma tabela de modelos de IA gerenciada no backoffice, contendo: código do modelo no GPTMaker (valor de `prefferModel`, ex.: `GPT_5_MINI`, `CLAUDE_4_5_HAIKU`), nome de exibição, descrição, custo em créditos por resposta, flag de ativo e flag de modelo padrão.

#### Scenario: Criar modelo
- **WHEN** um operador `ADMIN` cadastra um modelo com código válido e custo por resposta
- **THEN** o modelo fica disponível para seleção nos agentes de todos os tenants, qualquer que seja o plano

#### Scenario: Código duplicado
- **WHEN** um operador tenta cadastrar um código de modelo já existente e não removido
- **THEN** o sistema recusa o cadastro

#### Scenario: Modelo padrão único
- **WHEN** um modelo é marcado como padrão
- **THEN** qualquer outro modelo deixa de ser padrão

## REMOVED Requirements

### Requirement: Modelos permitidos por plano
**Reason**: a CRMThink libera os mesmos modelos a todos os planos; a lista por plano só duplicava
trabalho e não restringia nada na prática.
**Migration**: a disponibilidade passa a ser a do requisito "Disponibilidade de modelos
independente do plano". A tabela `plan_allowed_model` deixa de ser lida e escrita e é removida em
migration posterior.

## ADDED Requirements

### Requirement: Disponibilidade de modelos independente do plano
O sistema MUST oferecer ao tenant, para escolher no agente, todos os modelos ativos e atribuíveis,
sem consultar o plano do tenant; um tenant sem plano MUST ver os mesmos modelos que os demais. Um
modelo interno MUST seguir também a liberação por portal e a chave do motor próprio (spec
`openrouter-models`). O custo por resposta MUST ser exibido junto de cada modelo.

#### Scenario: Tenant escolhe modelo
- **WHEN** o administrador do tenant edita o modelo do agente
- **THEN** são oferecidos todos os modelos ativos e atribuíveis a ele, com o custo por resposta, qualquer que seja o plano

#### Scenario: Tenant sem plano
- **WHEN** um tenant sem plano abre a seleção de modelo
- **THEN** vê os mesmos modelos que um tenant com plano

#### Scenario: Modelo inativo
- **WHEN** um modelo está inativo
- **THEN** não é oferecido em novos agentes, e os agentes que já o usam continuam com ele
