## MODIFIED Requirements

### Requirement: Trocar o modelo entre motores
Trocar o modelo de um agente entre um modelo do GPTMaker e um interno MUST ser atômico: se a preparação do novo motor falhar (por exemplo, criar o agente no GPTMaker), a troca MUST ser recusada com erro claro e o modelo MUST permanecer o anterior. A troca MUST NOT apagar o agente do GPTMaker nem os dados do agente. O histórico de conversa de um motor MUST NOT ser transferido ao outro: a conversa continua sem o contexto anterior. Na troca para um modelo interno, os treinamentos de texto que o agente já tem MUST passar a ser indexados para o motor próprio, sem alterar os treinamentos existentes. O portal MUST salvar a troca sem pedir confirmação.

#### Scenario: Troca para interno
- **WHEN** o administrador troca o modelo de um agente do GPTMaker para um modelo interno
- **THEN** o agente passa a responder pelo motor próprio e o agente no GPTMaker permanece sem ser apagado

#### Scenario: Textos existentes na troca para interno
- **WHEN** um agente com treinamentos de texto troca para um modelo interno
- **THEN** esses textos passam a ser indexados e, concluída a indexação, o agente os usa nas respostas

#### Scenario: Volta para o GPTMaker
- **WHEN** o administrador troca de volta para um modelo do GPTMaker
- **THEN** o agente volta a responder pelo GPTMaker; se ele nunca existiu lá, é criado nesse momento

#### Scenario: Falha ao preparar o novo motor
- **WHEN** a troca para um modelo do GPTMaker exige criar o agente no GPTMaker e a criação falha
- **THEN** a troca é recusada com erro claro e o agente continua com o modelo interno anterior

#### Scenario: Aviso de contexto
- **WHEN** o administrador escolhe um modelo de outro motor e salva
- **THEN** a troca é feita sem aviso nem pedido de confirmação
