## MODIFIED Requirements

### Requirement: Transparência do que o motor interno não cobre
Enquanto não cobrir, o sistema MUST indicar, na tela do agente de motor interno, que MCP do cliente, agenda e gatilhos não funcionam nesse motor, que treinamentos de site, de vídeo e de documento não são tratados e que regras de transferência para outros agentes, vindas de uma função, não são aplicadas. O backoffice MUST mostrar o motor de cada agente e, na visão do agente, o estado de indexação de cada treinamento. A tela de treinamentos MUST NOT repetir esse aviso.

#### Scenario: Recurso indisponível no agente interno
- **WHEN** o administrador abre a tela de um agente de motor interno
- **THEN** a tela indica que agenda, MCP do cliente e gatilhos não funcionam nesse motor

#### Scenario: Treinamento não tratado
- **WHEN** o administrador abre os treinamentos de um agente de motor interno
- **THEN** a tela não mostra aviso do motor e não oferece site nem vídeo

#### Scenario: Transferência da função não aplicada
- **WHEN** o administrador abre a função de um agente de motor interno que define transferência para outro agente
- **THEN** a tela indica que essa transferência não é aplicada nesse motor

#### Scenario: Motor visível no backoffice
- **WHEN** o operador lista os agentes de um tenant no backoffice
- **THEN** cada agente mostra se responde pelo GPTMaker ou pelo motor interno

#### Scenario: Indexação visível no backoffice
- **WHEN** o operador abre a visão de um agente de motor interno
- **THEN** cada treinamento mostra se está em processamento, concluído ou falho

