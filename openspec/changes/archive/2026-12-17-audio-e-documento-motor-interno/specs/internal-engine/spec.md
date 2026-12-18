# Spec Delta

## MODIFIED Requirements

### Requirement: Resposta do agente pelo motor interno
O motor interno MUST responder usando o comportamento configurado no agente (nome da função, site, descrição, tipo, tom de comunicação e instruções), as configurações do agente e a data e hora atuais no fuso do agente, além do histórico recente da sessão atual da conversa e dos resultados de ferramenta já obtidos nela, respeitando o limite de contexto do modelo. O histórico enviado MUST pertencer apenas ao diálogo, à sessão e ao tenant da mensagem. Os resultados de ferramenta MUST entrar como informação para consulta, delimitada e declarada como não sendo instrução. Uma imagem recebida MUST ser considerada na resposta quando o modelo a suporta; áudio e documento recebidos MUST ser transformados em texto antes da resposta (capacidade `agent-media-understanding`). A resposta MUST seguir o mesmo formato de entrega ao Bitrix do motor do GPTMaker. Quando o agente tem ferramentas (capacidade `agent-engine-tools`), o motor MUST oferecê-las ao modelo e executar as que ele pedir antes de responder, dentro do máximo de ciclos. Se o modelo do agente não aceitar ferramentas e o agente tiver alguma, a resposta MUST falhar com erro claro, sem responder em silêncio como se elas não existissem.

#### Scenario: Resposta com histórico
- **WHEN** o cliente envia a terceira mensagem de uma sessão
- **THEN** a resposta considera as duas trocas anteriores da mesma sessão e nenhuma de outra sessão, de outro diálogo ou de outro tenant

#### Scenario: Histórico maior que o contexto
- **WHEN** o histórico da sessão não cabe no contexto do modelo
- **THEN** as mensagens mais antigas são deixadas de fora e as mais recentes são mantidas

#### Scenario: Imagem recebida
- **WHEN** o cliente envia uma imagem e o modelo suporta imagens
- **THEN** a resposta considera o conteúdo da imagem

#### Scenario: Áudio recebido
- **WHEN** o cliente envia somente um áudio a um agente de motor interno
- **THEN** o áudio é transcrito, o agente responde e a resposta é debitada como as demais

#### Scenario: Resposta com ferramenta
- **WHEN** o modelo pede uma ferramenta do agente antes de responder
- **THEN** o motor executa a ferramenta, devolve o resultado ao modelo e entrega a resposta final ao cliente

#### Scenario: Histórico sem resultado de ferramenta
- **WHEN** uma resposta usou uma ferramenta que falhou ou que não é de consulta ao CRM
- **THEN** o histórico guarda só a mensagem do cliente e a resposta final do agente

#### Scenario: Resultado de ferramenta já obtido
- **WHEN** o agente consultou o cliente no CRM na primeira mensagem da sessão e o cliente envia a segunda
- **THEN** o modelo recebe o resultado da consulta junto do histórico e não precisa consultar de novo

#### Scenario: Modelo sem suporte a ferramentas
- **WHEN** o modelo do agente recusa a requisição por não aceitar ferramentas e o agente tem ferramentas
- **THEN** a mensagem falha com erro permanente claro, a conversa segue para um atendente e nada é debitado

### Requirement: Transparência do que o motor interno não cobre
Enquanto não cobrir, o sistema MUST indicar, na tela do agente de motor interno, que MCP do cliente, agenda e gatilhos não funcionam nesse motor, que treinamentos de site, de vídeo e de documento não são tratados, que a imagem de um treinamento de texto não é enviada ao cliente e que regras de transferência para outros agentes, vindas de uma função, não são aplicadas. O backoffice MUST mostrar o motor de cada agente e, na visão do agente, o estado de indexação de cada treinamento.

#### Scenario: Recurso indisponível no agente interno
- **WHEN** o administrador abre a tela de um agente de motor interno
- **THEN** a tela indica que agenda, MCP do cliente e gatilhos não funcionam nesse motor

#### Scenario: Treinamento não tratado
- **WHEN** o administrador abre os treinamentos de um agente de motor interno
- **THEN** a tela indica que site, vídeo, documento e a imagem do texto não são tratados nesse motor

#### Scenario: Transferência da função não aplicada
- **WHEN** o administrador abre a função de um agente de motor interno que define transferência para outro agente
- **THEN** a tela indica que essa transferência não é aplicada nesse motor

#### Scenario: Motor visível no backoffice
- **WHEN** o operador lista os agentes de um tenant no backoffice
- **THEN** cada agente mostra se responde pelo GPTMaker ou pelo motor interno

#### Scenario: Indexação visível no backoffice
- **WHEN** o operador abre a visão de um agente de motor interno
- **THEN** cada treinamento mostra se está em processamento, concluído ou falho

