# Spec Delta

## ADDED Requirements

### Requirement: Ferramenta de registro de lacuna
O motor interno MUST oferecer ao modelo, em toda mensagem de um agente de motor interno cujo modelo não esteja gravado como sem suporte a ferramentas, a ferramenta interna `registrar_lacuna`, independente de o agente ter intenções ou acesso ao CRM, e MUST incluir no prompt de sistema, junto da instrução de falta de conhecimento do agente, a orientação de chamá-la quando a informação pedida não estiver no material de consulta nem nas instruções e de **não** chamá-la para saudações, agradecimentos, mensagens sem pergunta, pedidos que o agente cumpre por ferramenta ou perguntas já respondidas na conversa. O argumento é a pergunta do cliente, reescrita de forma autônoma. A ferramenta MUST validar a pergunta, devolver ao modelo um texto curto de confirmação (sem repetir a pergunta nem expor ids) e deixar a lacuna para ser gravada pelo motor depois de a resposta ser salva, conforme a capacidade `agent-unanswered-questions`. Ela MUST NOT gerar débito de créditos nem ser tratada como ação do cliente: a oferta da ferramenta MUST NOT ligar o guia de ferramentas do prompt nem a regra de resultado de ferramenta quando ela é a única oferecida. A chamada MUST aparecer no rastro da resposta como ferramenta interna, com os argumentos sujeitos ao limite de truncamento do rastro. No chat de teste a ferramenta MUST responder como concluída sem gravar. Argumento inválido MUST voltar ao modelo como texto amigável e MUST NOT derrubar a conversa. Um agente cujo modelo está gravado como sem suporte a ferramentas MUST NOT receber a ferramenta, e o portal MUST NOT mostrar a aba como se o registro funcionasse sem avisar o motivo.

#### Scenario: Ferramenta oferecida sem intenções
- **WHEN** um agente de motor interno sem intenções nem acesso ao CRM recebe uma mensagem de cliente numa conversa real
- **THEN** a lista de ferramentas enviada ao modelo contém `registrar_lacuna`

#### Scenario: Orientação no prompt
- **WHEN** o motor monta o prompt de sistema de um agente de motor interno
- **THEN** a seção de falta de conhecimento diz quando chamar `registrar_lacuna` e quando não chamar

#### Scenario: Resposta ao cliente continua
- **WHEN** o modelo chama `registrar_lacuna` e depois escreve a resposta de falta de conhecimento
- **THEN** o cliente recebe só o texto da resposta, sem menção ao registro

#### Scenario: Chat de teste
- **WHEN** o modelo chama `registrar_lacuna` no chat de teste
- **THEN** a ferramenta devolve confirmação ao modelo e nenhuma lacuna é gravada

#### Scenario: Argumento inválido
- **WHEN** o modelo chama `registrar_lacuna` sem a pergunta
- **THEN** o modelo recebe um texto amigável pedindo a pergunta, nada é gravado e a conversa segue sem erro técnico para o cliente

#### Scenario: Modelo sem suporte a ferramentas
- **WHEN** o modelo do agente está gravado como sem suporte a ferramentas
- **THEN** `registrar_lacuna` não é oferecida e a aba Lacunas mostra o aviso de que o registro não está ativo para esse modelo

#### Scenario: Só a ferramenta de lacuna
- **WHEN** o agente não tem intenções nem acesso ao CRM e `registrar_lacuna` é a única ferramenta
- **THEN** o prompt não traz o guia de ferramentas nem a regra de resultado de ferramenta

#### Scenario: Modelo que recusa ferramentas
- **WHEN** o modelo do agente, de capacidade desconhecida, recusa a requisição porque ela traz `tools` e `registrar_lacuna` é a única ferramenta oferecida
- **THEN** o motor refaz a chamada sem ferramentas, a conversa segue como antes de existir o registro e nenhuma lacuna é gravada
