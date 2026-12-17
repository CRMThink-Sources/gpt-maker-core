# internal-engine Specification

## Purpose

Define como o agente passa a responder as conversas por um motor próprio, no lugar do GPTMaker, quando usa um modelo interno do OpenRouter: escolha do motor, resposta, histórico, medição de uso, limites e liberação controlada.

## Requirements

### Requirement: Motor definido pelo modelo do agente
O sistema MUST responder as conversas de um agente pelo motor do provedor do modelo dele: agente com modelo do GPTMaker responde pelo GPTMaker, com o comportamento atual inalterado, e agente com modelo interno (OpenRouter) responde pelo motor próprio. O motor MUST ser decidido a cada mensagem recebida, no momento em que ela é aceita para resposta. Um agente de motor interno MUST poder existir sem agente correspondente no GPTMaker.

#### Scenario: Agente GPTMaker não muda
- **WHEN** um agente com modelo do GPTMaker recebe uma mensagem
- **THEN** a resposta vem do GPTMaker, com o mesmo contexto, o mesmo tratamento de anexos e o mesmo débito de antes

#### Scenario: Agente com modelo interno
- **WHEN** um agente com modelo interno recebe uma mensagem no canal do Bitrix
- **THEN** a resposta é gerada pelo motor próprio e publicada no mesmo diálogo, sem chamar o GPTMaker

#### Scenario: Troca de modelo com mensagem em andamento
- **WHEN** o modelo do agente é trocado de GPTMaker para interno enquanto uma mensagem ainda não foi aceita para resposta
- **THEN** essa mensagem é respondida pelo motor do modelo vigente no momento em que é aceita

### Requirement: Liberação do motor por chave de ambiente
O sistema MUST manter o motor interno desligado por padrão. Com o motor desligado, nenhum modelo interno MUST ser atribuível a agente nem aparecer ao portal, e nenhum agente MUST ser afetado. Com o motor ligado, um modelo interno MUST ser atribuível e listado apenas a tenants que o plano e a liberação por portal permitem.

#### Scenario: Motor desligado
- **WHEN** o motor está desligado e um cliente abre a seleção de modelo do agente
- **THEN** nenhum modelo interno aparece e a atribuição de um modelo interno é recusada

#### Scenario: Motor ligado e tenant liberado
- **WHEN** o motor está ligado e o tenant tem acesso a um modelo interno
- **THEN** o modelo aparece na seleção do agente e pode ser atribuído

#### Scenario: Motor ligado e tenant sem acesso
- **WHEN** o motor está ligado e o tenant não está na lista de um modelo interno restrito
- **THEN** o modelo não aparece e a atribuição é recusada sem revelar que o modelo existe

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

### Requirement: Configurações do agente no motor interno
O motor interno MUST cumprir as configurações do agente que o GPTMaker cumpre hoje, exceto `enabledReminder` e `messageGroupingTime`, que MUST ser informadas na tela do agente como não suportadas neste motor. Neste corte, `splitMessages` é cumprido pedindo ao modelo mensagens curtas em parágrafos (o canal publica uma mensagem por resposta), `onLackKnowLedge` (base de conhecimento) passa a valer com a capacidade `agent-knowledge-base`, e `enabledHumanTransfer` (ferramenta de transferência) passa a ter efeito na change `motor-intencoes-crm`; ficam aceitos e guardados até lá. `knowledgeByFunction` segue aceito e guardado, sem efeito, e a tela MUST indicar isso. Isso inclui dividir a resposta em mensagens (`splitMessages`), emojis (`enabledEmoji`), limitar assuntos (`limitSubjects`), assinar mensagens (`signMessages`), fuso (`timezone`), transferência para humano (`enabledHumanTransfer`), limite diário de mensagens (`maxDailyMessages`) e o comportamento sem conhecimento (`onLackKnowLedge`).

#### Scenario: Configuração cumprida
- **WHEN** um agente de motor interno tem a assinatura de mensagens ligada
- **THEN** as respostas saem assinadas como as de um agente do GPTMaker com a mesma configuração

#### Scenario: Configuração não suportada
- **WHEN** o administrador abre a configuração de um agente de motor interno
- **THEN** o lembrete, o agrupamento de mensagens e o conhecimento por função aparecem indicados como não suportados neste motor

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

### Requirement: Medição de uso com débito fixo
Cada resposta entregue pelo motor interno MUST registrar os tokens de entrada e de saída e o custo estimado em dólar pelo preço gravado do modelo. O débito de créditos do cliente MUST continuar sendo o custo fixo por resposta do modelo, uma única vez por mensagem, sem depender dos tokens medidos. O sistema MUST expor uma indicação de margem (custo estimado acima do valor dos créditos debitados) para alerta operacional.

#### Scenario: Resposta registrada
- **WHEN** o motor interno entrega uma resposta
- **THEN** os tokens e o custo estimado ficam registrados e o tenant é debitado do custo fixo do modelo

#### Scenario: Tokens não alteram o débito
- **WHEN** duas respostas do mesmo modelo usam quantidades muito diferentes de tokens
- **THEN** as duas debitam o mesmo número de créditos

#### Scenario: Margem negativa
- **WHEN** o custo estimado de uma resposta supera o valor dos créditos debitados
- **THEN** a indicação de margem reflete a perda para que a operação possa agir

### Requirement: Limites de proteção de custo
O sistema MUST limitar, por agente e por tenant, os tokens por resposta, o número de ciclos de resposta e o número de respostas por dia. Ao atingir o limite diário, o agente MUST responder uma única vez com uma mensagem fixa e neutra e, em seguida, transferir o diálogo para um humano se a transferência estiver habilitada; caso contrário MUST deixar de responder naquele período. O limite MUST NOT derrubar o processamento das demais conversas.

#### Scenario: Limite diário atingido com transferência habilitada
- **WHEN** o agente atinge o limite diário e a transferência para humano está ligada
- **THEN** o cliente recebe uma mensagem neutra uma vez e o diálogo é transferido para um humano

#### Scenario: Limite diário atingido sem transferência
- **WHEN** o agente atinge o limite diário e a transferência está desligada
- **THEN** o cliente recebe a mensagem neutra uma vez e as mensagens seguintes do período não são respondidas

#### Scenario: Limite próprio do agente
- **WHEN** o agente atinge o `maxDailyMessages` que o cliente configurou
- **THEN** a ação escolhida vale: pausa de 30 s a 1 h e parar no dia deixam o agente em silêncio sem aviso, e transferir (padrão) envia o aviso neutro uma vez e passa o diálogo a um humano

#### Scenario: Retentativa não gasta o limite
- **WHEN** a mesma mensagem é reprocessada por falha do provedor
- **THEN** ela conta uma única vez no limite diário, e a retentativa da mensagem que recebeu o aviso o entrega de novo

#### Scenario: Aviso de limite não é debitado
- **WHEN** o aviso de limite diário é entregue ao cliente
- **THEN** ele não é tratado como resposta do modelo: não gera débito nem registro de uso

#### Scenario: Ciclos de ferramenta esgotados
- **WHEN** o modelo continua pedindo ferramentas além do máximo de ciclos configurado
- **THEN** a resposta falha com erro permanente, nada é gravado no histórico nem debitado

#### Scenario: Outros agentes seguem
- **WHEN** um agente atinge seu limite
- **THEN** os demais agentes e tenants continuam respondendo normalmente

### Requirement: Falha do motor sem débito
Se o motor interno não conseguir produzir a resposta (provedor indisponível, resposta inválida, tempo esgotado), o sistema MUST seguir o mesmo tratamento de falha de entrega do motor do GPTMaker: tentar novamente quando a falha for transitória, encaminhar a conversa a um atendente quando esgotar as tentativas e MUST NOT debitar créditos. Segredos de acesso ao provedor MUST NOT aparecer em resposta, log ou mensagem de erro.

#### Scenario: Provedor indisponível
- **WHEN** o OpenRouter não responde dentro do tempo limite após as novas tentativas
- **THEN** a conversa segue para um atendente e nenhum crédito é debitado

#### Scenario: Falha permanente
- **WHEN** o provedor recusa a requisição por erro que repetir não resolve
- **THEN** a mensagem não é repetida, a conversa segue para um atendente e nada é debitado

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
