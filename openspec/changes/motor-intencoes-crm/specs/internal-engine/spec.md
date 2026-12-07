# Spec Delta

## MODIFIED Requirements

### Requirement: Resposta do agente pelo motor interno
O motor interno MUST responder usando o comportamento configurado no agente (nome da função, site, descrição, tipo, tom de comunicação e instruções), as configurações do agente e a data e hora atuais no fuso do agente, além do histórico recente da conversa, respeitando o limite de contexto do modelo. O histórico enviado MUST pertencer apenas ao diálogo e ao tenant da mensagem. Uma imagem recebida MUST ser considerada na resposta quando o modelo a suporta; áudio recebido MUST ser ignorado neste corte. A resposta MUST seguir o mesmo formato de entrega ao Bitrix do motor do GPTMaker. Quando o agente tem ferramentas (capacidade `agent-engine-tools`), o motor MUST oferecê-las ao modelo e executar as que ele pedir antes de responder, dentro do máximo de ciclos; o histórico MUST guardar apenas a mensagem do cliente e a resposta final do agente, nunca o resultado das ferramentas. Se o modelo do agente não aceitar ferramentas e o agente tiver alguma, a resposta MUST falhar com erro claro, sem responder em silêncio como se elas não existissem.

#### Scenario: Resposta com histórico
- **WHEN** o cliente envia a terceira mensagem de um diálogo
- **THEN** a resposta considera as duas trocas anteriores do mesmo diálogo e nenhuma de outro diálogo ou tenant

#### Scenario: Histórico maior que o contexto
- **WHEN** o histórico do diálogo não cabe no contexto do modelo
- **THEN** as mensagens mais antigas são deixadas de fora e as mais recentes são mantidas

#### Scenario: Imagem recebida
- **WHEN** o cliente envia uma imagem e o modelo suporta imagens
- **THEN** a resposta considera o conteúdo da imagem

#### Scenario: Áudio recebido
- **WHEN** o cliente envia somente um áudio a um agente de motor interno
- **THEN** o áudio é ignorado, nada é respondido nem debitado, e o fato é registrado sem o conteúdo

#### Scenario: Resposta com ferramenta
- **WHEN** o modelo pede uma ferramenta do agente antes de responder
- **THEN** o motor executa a ferramenta, devolve o resultado ao modelo e entrega a resposta final ao cliente

#### Scenario: Histórico sem resultado de ferramenta
- **WHEN** uma resposta usou ferramentas de CRM
- **THEN** o histórico do diálogo guarda só a mensagem do cliente e a resposta final do agente

#### Scenario: Modelo sem suporte a ferramentas
- **WHEN** o modelo do agente recusa a requisição por não aceitar ferramentas e o agente tem ferramentas
- **THEN** a mensagem falha com erro permanente claro, a conversa segue para um atendente e nada é debitado
