## ADDED Requirements

### Requirement: Sessão do diálogo delimita o histórico
O sistema MUST registrar o início da sessão de um diálogo do canal quando o Bitrix coloca o bot nele (evento `ONIMBOTV2JOINCHAT`). O histórico e os resultados de ferramenta enviados ao modelo MUST ser apenas os posteriores ao início da sessão atual; o que veio antes MUST permanecer guardado, sob a mesma retenção, sem entrar no contexto. O registro MUST ser idempotente: o mesmo evento entregue de novo, ou fora de ordem, MUST NOT mover o início da sessão para trás nem esconder mensagens da sessão em andamento. Diálogo sem início registrado, e a conversa de teste do agente, MUST usar o histórico inteiro do contexto, como antes.

#### Scenario: Conversa reaberta no mesmo diálogo
- **WHEN** o Bitrix reabre uma conversa no mesmo diálogo e coloca o bot nela de novo
- **THEN** a primeira mensagem da nova sessão é respondida sem as mensagens e resultados de ferramenta da sessão anterior

#### Scenario: Evento repetido durante a conversa
- **WHEN** o evento de entrada do bot chega de novo logo depois de já ter sido processado
- **THEN** o início da sessão não muda e o histórico da sessão em andamento continua no contexto

#### Scenario: Diálogo sem início de sessão
- **WHEN** o diálogo é anterior a esta funcionalidade e nunca recebeu o evento
- **THEN** o histórico enviado é o mesmo de antes

## MODIFIED Requirements

### Requirement: Resposta do agente pelo motor interno
O motor interno MUST responder usando o comportamento configurado no agente (nome da função, site, descrição, tipo, tom de comunicação e instruções), as configurações do agente e a data e hora atuais no fuso do agente, além do histórico recente da sessão atual da conversa e dos resultados de ferramenta já obtidos nela, respeitando o limite de contexto do modelo. O histórico enviado MUST pertencer apenas ao diálogo, à sessão e ao tenant da mensagem. Os resultados de ferramenta MUST entrar como informação para consulta, delimitada e declarada como não sendo instrução. Uma imagem recebida MUST ser considerada na resposta quando o modelo a suporta; áudio recebido MUST ser ignorado neste corte. A resposta MUST seguir o mesmo formato de entrega ao Bitrix do motor do GPTMaker. Quando o agente tem ferramentas (capacidade `agent-engine-tools`), o motor MUST oferecê-las ao modelo e executar as que ele pedir antes de responder, dentro do máximo de ciclos. Se o modelo do agente não aceitar ferramentas e o agente tiver alguma, a resposta MUST falhar com erro claro, sem responder em silêncio como se elas não existissem.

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
- **THEN** o áudio é ignorado, nada é respondido nem debitado, e o fato é registrado sem o conteúdo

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

### Requirement: Histórico próprio das conversas
O sistema MUST guardar o histórico das conversas respondidas pelo motor interno, isolado por tenant e por diálogo, com o conteúdo cifrado. Além do texto de cliente e resposta, MUST guardar o resultado das ferramentas de consulta ao CRM que terminaram bem, truncado a um limite, sem os argumentos da chamada; resultado de ferramenta que falhou, ou de ferramenta que não é só de consulta (ação no Bitrix24, API do cliente), MUST NOT ser guardado. O conteúdo MUST NOT aparecer em logs nem no backoffice. O histórico MUST ser apagado automaticamente após o prazo de retenção, de 90 dias por padrão e configurável por ambiente. O histórico de um tenant MUST NOT ser lido nem enviado em contexto de outro tenant.

#### Scenario: Retenção
- **WHEN** uma mensagem do histórico completa 90 dias
- **THEN** ela é apagada e deixa de fazer parte do contexto

#### Scenario: Isolamento
- **WHEN** dois tenants têm diálogos com o mesmo identificador
- **THEN** o histórico de cada um é usado só nas respostas do próprio tenant

#### Scenario: Conteúdo protegido
- **WHEN** o histórico é gravado e as operações são registradas em log
- **THEN** o texto das mensagens e os resultados de ferramenta ficam cifrados no armazenamento e não aparecem no log

#### Scenario: Ferramenta que falhou
- **WHEN** uma ferramenta termina em falha, tempo esgotado ou argumento inválido, ou executa uma ação em vez de consultar
- **THEN** nada dela é guardado no histórico
