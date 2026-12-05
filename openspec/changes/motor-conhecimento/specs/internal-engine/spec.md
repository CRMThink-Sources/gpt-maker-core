# Spec Delta

## MODIFIED Requirements

### Requirement: Trocar o modelo entre motores
Trocar o modelo de um agente entre um modelo do GPTMaker e um interno MUST ser atômico: se a preparação do novo motor falhar (por exemplo, criar o agente no GPTMaker), a troca MUST ser recusada com erro claro e o modelo MUST permanecer o anterior. A troca MUST NOT apagar o agente do GPTMaker nem os dados do agente. O histórico de conversa de um motor MUST NOT ser transferido ao outro: a conversa continua sem o contexto anterior. Na troca para um modelo interno, os treinamentos de texto que o agente já tem MUST passar a ser indexados para o motor próprio, sem alterar os treinamentos existentes. O portal MUST avisar isso antes de confirmar a troca.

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
- **WHEN** o administrador escolhe um modelo de outro motor
- **THEN** o portal informa que a conversa recomeça sem o contexto anterior e pede confirmação

### Requirement: Configurações do agente no motor interno
O motor interno MUST cumprir as configurações do agente que o GPTMaker cumpre hoje, exceto `enabledReminder` e `messageGroupingTime`, que MUST ser informadas na tela do agente como não suportadas neste motor. Neste corte, `splitMessages` é cumprido pedindo ao modelo mensagens curtas em parágrafos (o canal publica uma mensagem por resposta), `onLackKnowLedge` (base de conhecimento) passa a valer com a capacidade `agent-knowledge-base`, e `enabledHumanTransfer` (ferramenta de transferência) passa a ter efeito na change `motor-intencoes-crm`; ficam aceitos e guardados até lá. `knowledgeByFunction` segue aceito e guardado, sem efeito, e a tela MUST indicar isso. Isso inclui dividir a resposta em mensagens (`splitMessages`), emojis (`enabledEmoji`), limitar assuntos (`limitSubjects`), assinar mensagens (`signMessages`), fuso (`timezone`), transferência para humano (`enabledHumanTransfer`), limite diário de mensagens (`maxDailyMessages`) e o comportamento sem conhecimento (`onLackKnowLedge`).

#### Scenario: Configuração cumprida
- **WHEN** um agente de motor interno tem a assinatura de mensagens ligada
- **THEN** as respostas saem assinadas como as de um agente do GPTMaker com a mesma configuração

#### Scenario: Configuração não suportada
- **WHEN** o administrador abre a configuração de um agente de motor interno
- **THEN** o lembrete, o agrupamento de mensagens e o conhecimento por função aparecem indicados como não suportados neste motor

### Requirement: Transparência do que o motor interno não cobre
Enquanto não cobrir, o sistema MUST indicar, na tela do agente de motor interno, que MCP do cliente, agenda e gatilhos não funcionam nesse motor, que treinamentos de site, de vídeo e de documento e áudio recebido não são tratados, e que a imagem de um treinamento de texto não é enviada ao cliente. O backoffice MUST mostrar o motor de cada agente e, na visão do agente, o estado de indexação de cada treinamento.

#### Scenario: Recurso indisponível no agente interno
- **WHEN** o administrador abre a tela de um agente de motor interno
- **THEN** a tela indica que agenda, MCP do cliente e gatilhos não funcionam nesse motor

#### Scenario: Treinamento não tratado
- **WHEN** o administrador abre os treinamentos de um agente de motor interno
- **THEN** a tela indica que site, vídeo, documento e a imagem do texto não são tratados nesse motor

#### Scenario: Motor visível no backoffice
- **WHEN** o operador lista os agentes de um tenant no backoffice
- **THEN** cada agente mostra se responde pelo GPTMaker ou pelo motor interno

#### Scenario: Indexação visível no backoffice
- **WHEN** o operador abre a visão de um agente de motor interno
- **THEN** cada treinamento mostra se está em processamento, concluído ou falho
