## MODIFIED Requirements

### Requirement: Liberar modelo interno por portal
O sistema MUST permitir restringir um modelo interno a uma lista de portais (tenants) escolhida pelo operador. Com a restrição ligada, apenas os portais da lista MUST ter acesso ao modelo; com a restrição desligada, todos os portais MUST ter acesso, qualquer que seja o plano. O plano do tenant MUST NOT influenciar o acesso. Alterações da lista e da restrição MUST ser registradas na auditoria do backoffice com autor e data. Remover um portal da lista MUST NOT apagar dados do portal.

#### Scenario: Restringir a portais
- **WHEN** o operador liga a restrição e seleciona dois portais
- **THEN** apenas esses dois portais têm acesso ao modelo; os demais não

#### Scenario: Portal na lista com plano que não permite
- **WHEN** um portal está na lista e o plano dele, ou a falta de plano, antes impediria o acesso ao modelo
- **THEN** o portal tem acesso ao modelo, porque o plano não influencia

#### Scenario: Abrir para todos
- **WHEN** o operador desliga a restrição
- **THEN** todos os portais passam a ter acesso, e a lista de portais é preservada caso a restrição seja religada

#### Scenario: Registro de auditoria
- **WHEN** o operador altera a lista de portais
- **THEN** a auditoria registra quem alterou, quando e quais portais entraram e saíram

### Requirement: Impedir uso de modelo interno por agentes antes do motor
Enquanto o motor próprio de execução estiver desligado (chave de ambiente), o sistema MUST NOT exibir modelos internos em nenhuma listagem do portal do cliente, MUST recusar atribuir um modelo interno a qualquer agente (na criação, na edição ou por migração de modelo removido) e MUST NOT enviar o identificador de um modelo interno ao GPTMaker. Com o motor ligado, um modelo interno MUST poder ser atribuído a agente e listado ao portal apenas para tenants que a liberação por portal permite. Em qualquer situação, um modelo interno MUST NOT ser enviado ao GPTMaker como modelo de um agente, MUST NOT ser definido como modelo padrão e MUST NOT ser escolhido como substituto na remoção de outro modelo. A exclusão de um modelo interno MUST NOT migrar agentes para outro modelo interno.

#### Scenario: Portal não vê o modelo
- **WHEN** o motor está desligado e um cliente abre a seleção de modelo do agente, mesmo estando na lista de um modelo interno
- **THEN** o modelo interno não aparece

#### Scenario: Atribuição recusada
- **WHEN** o motor está desligado e uma requisição tenta definir um modelo interno em um agente
- **THEN** o sistema recusa com erro claro e o agente permanece com o modelo anterior

#### Scenario: Atribuição com o motor ligado
- **WHEN** o motor está ligado e um tenant com acesso ao modelo interno o define em um agente
- **THEN** o sistema aceita e o agente passa a responder pelo motor próprio

#### Scenario: Tenant sem acesso com o motor ligado
- **WHEN** o motor está ligado e um tenant sem acesso a um modelo interno restrito tenta atribuí-lo
- **THEN** o sistema recusa sem revelar que o modelo existe

#### Scenario: Sincronização com o GPTMaker
- **WHEN** qualquer agente é criado ou atualizado no GPTMaker
- **THEN** o modelo enviado é sempre um modelo do GPTMaker

#### Scenario: Padrão
- **WHEN** o operador tenta marcar um modelo interno como padrão
- **THEN** o sistema recusa

#### Scenario: Substituto
- **WHEN** o operador remove um modelo e escolhe um modelo interno como substituto
- **THEN** o sistema recusa
