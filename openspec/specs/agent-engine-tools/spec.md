# agent-engine-tools Specification

# Spec Delta

## Purpose

Permite que o agente de motor interno aja durante a conversa: executar as intenções do agente (ações no Bitrix24 e chamadas à API do cliente) e consultar o CRM, sem depender do GPTMaker, com isolamento por tenant e proteção contra uso indevido das chamadas de saída.

## Requirements

### Requirement: Ferramentas oferecidas ao modelo
O motor interno MUST oferecer ao modelo, a cada mensagem, uma ferramenta por intenção ativa do agente, as ferramentas ativas das conexões MCP conectadas do agente e, se o acesso ao CRM do agente estiver habilitado, as ferramentas de CRM `consultar_cliente`, `negocios_do_cliente` e `etapas_do_funil`. Cada ferramenta de intenção MUST descrever quando usar (o texto da intenção) e pedir os campos da intenção, com os obrigatórios marcados como tais. Cada ferramenta MCP MUST ser oferecida com a descrição e o esquema de entrada do servidor. O motor MUST NOT oferecer intenção inativa, apagada ou de outro agente ou tenant, ferramenta MCP desativada ou de conexão que não esteja conectada ou que seja de outro agente ou tenant, nem ferramentas de agenda. Um agente sem intenção ativa, sem ferramenta MCP ativa e sem CRM habilitado MUST conversar sem ferramentas.

#### Scenario: Intenção ativa vira ferramenta
- **WHEN** um agente de motor interno com uma intenção ativa que coleta nome e telefone recebe uma mensagem
- **THEN** o modelo recebe essa intenção como ferramenta, com nome e telefone como campos e o texto de quando usar

#### Scenario: Intenção desativada
- **WHEN** a intenção foi desativada ou apagada
- **THEN** o modelo não a recebe e nenhuma chamada a ela é executada

#### Scenario: Ferramenta MCP ativa
- **WHEN** o agente tem uma conexão MCP conectada com uma ferramenta ativa
- **THEN** o modelo recebe essa ferramenta com a descrição e o esquema do servidor

#### Scenario: CRM habilitado
- **WHEN** o acesso ao CRM do agente está habilitado
- **THEN** o modelo recebe as três ferramentas de CRM

#### Scenario: CRM desabilitado
- **WHEN** o acesso ao CRM do agente está desabilitado
- **THEN** o modelo não recebe ferramentas de CRM

#### Scenario: Sem ferramentas
- **WHEN** o agente não tem intenção ativa, ferramenta MCP ativa nem CRM habilitado
- **THEN** a conversa segue como antes, sem ferramentas na chamada ao modelo

### Requirement: Execução de intenção de ação no Bitrix24
Quando o modelo chamar uma intenção de ação no Bitrix24, o motor MUST executar as ações da intenção em ordem, com os campos coletados, no portal do tenant do agente, e MUST devolver ao modelo um texto curto do que foi feito e do que falhou, sem detalhe técnico. A execução MUST ser registrada como no GPTMaker (status, campos, diálogo, resultado e duração). Uma chamada repetida com os mesmos campos no mesmo diálogo, em até cinco minutos e sem edição da intenção, MUST devolver o resultado anterior sem executar de novo. Numa conversa de teste, as ações MUST NOT ser executadas e o modelo MUST receber a informação de que foram simuladas. A transferência para humano MUST ser agendada para depois da entrega da resposta que o modelo está montando.

#### Scenario: Ações executadas
- **WHEN** o modelo chama uma intenção que cria um lead e uma tarefa
- **THEN** as duas ações são executadas em ordem no portal, a execução é registrada como sucesso e o modelo recebe o resumo do que foi feito

#### Scenario: Falha parcial
- **WHEN** a primeira ação funciona e a segunda falha
- **THEN** o modelo recebe que foi feito em parte e que a equipe vai verificar, a execução é registrada como falha e nenhum erro técnico chega ao modelo

#### Scenario: Chamada repetida
- **WHEN** o modelo chama a mesma intenção com os mesmos campos no mesmo diálogo dois minutos depois
- **THEN** o resultado anterior é devolvido e as ações não rodam de novo

#### Scenario: Conversa de teste
- **WHEN** o modelo chama uma intenção durante a conversa de teste do app
- **THEN** nada é executado no portal e o modelo recebe que as ações foram simuladas

#### Scenario: Transferência para humano
- **WHEN** a intenção chamada inclui transferir para um atendente
- **THEN** a transferência é agendada para depois da resposta ao cliente e o modelo recebe a orientação de avisar que uma pessoa vai atender

#### Scenario: Portal inativo
- **WHEN** o tenant do agente não está ativo
- **THEN** a ação não é executada e o modelo recebe que a equipe vai dar continuidade

### Requirement: Execução de intenção de API do cliente
Quando o modelo chamar uma intenção de API do cliente, o motor MUST chamar a URL configurada com o método, os cabeçalhos (decifrados só para a chamada), os parâmetros e o corpo da intenção, com os campos coletados, e MUST devolver ao modelo o corpo da resposta (modo API) ou as instruções da intenção (modo instruções). A chamada MUST ter tempo máximo e tamanho máximo de resposta; resposta maior que o máximo MUST ser truncada antes de chegar ao modelo. O motor MUST recusar destinos que resolvam para endereço privado, de loopback, de link-local ou de serviço de metadados, inclusive em redirecionamentos, e MUST limitar o número de redirecionamentos. Cabeçalhos, parâmetros, corpo enviado e corpo recebido MUST NOT aparecer em log, métrica ou mensagem de erro. Numa conversa de teste, a API do cliente MUST NOT ser chamada e o modelo MUST receber a informação de que foi simulada.

#### Scenario: Resposta da API devolvida ao modelo
- **WHEN** a intenção está no modo API e a API do cliente responde com um JSON
- **THEN** o modelo recebe esse corpo para formular a resposta ao cliente

#### Scenario: Modo instruções
- **WHEN** a intenção está no modo instruções
- **THEN** a API é chamada e o modelo recebe as instruções da intenção, não o corpo da resposta

#### Scenario: Destino privado
- **WHEN** a URL da intenção aponta para um endereço privado, loopback ou de metadados, ou resolve para um
- **THEN** a chamada não é feita e o modelo recebe que a ação não está disponível agora

#### Scenario: Redirecionamento para destino privado
- **WHEN** a API do cliente responde com redirecionamento para um endereço privado
- **THEN** o redirecionamento não é seguido e o modelo recebe que a ação não está disponível agora

#### Scenario: Resposta grande
- **WHEN** a API do cliente devolve um corpo maior que o máximo
- **THEN** o modelo recebe apenas a parte inicial dentro do máximo

#### Scenario: Tempo esgotado
- **WHEN** a API do cliente não responde no tempo máximo
- **THEN** o modelo recebe que a ação não está disponível agora e a conversa continua

#### Scenario: Segredo fora do log
- **WHEN** uma intenção com chave de API em cabeçalho é executada, com sucesso ou falha
- **THEN** nenhum log, métrica ou mensagem de erro contém o cabeçalho nem o corpo

#### Scenario: Conversa de teste
- **WHEN** o modelo chama uma intenção de API durante a conversa de teste do app
- **THEN** a API do cliente não é chamada e o modelo recebe que a chamada foi simulada

### Requirement: Ferramentas de CRM no motor interno
As ferramentas de CRM do motor interno MUST ser somente leitura e seguir a camada semântica, como no GPTMaker: `consultar_cliente` MUST identificar o cliente exclusivamente pelo vínculo do diálogo com o CRM e devolver os dados expostos, os negócios em andamento e a referência opaca do cliente; `negocios_do_cliente` MUST listar os negócios do cliente pela referência, com filtro de situação; `etapas_do_funil` MUST devolver os funis e as etapas. O cliente MUST NOT ser localizado por telefone, e-mail ou nome informados na conversa. As chamadas MUST respeitar o limite de chamadas por agente e o tempo máximo das ferramentas de CRM, e falha ou indisponibilidade do Bitrix24 MUST voltar ao modelo como texto orientando a responder sem os dados. Numa conversa de teste, o cliente é o simulado escolhido pelo testador, como no GPTMaker. O resultado das ferramentas de CRM MUST NOT ser gravado em log; no histórico da conversa só MUST entrar cifrado, truncado e restrito à sessão do diálogo (capacidade `internal-engine`, "Histórico próprio das conversas").

#### Scenario: Cliente identificado pelo diálogo
- **WHEN** o modelo chama `consultar_cliente` numa conversa da Linha Aberta vinculada a um contato
- **THEN** recebe os dados expostos do contato, os negócios em andamento e a referência do cliente

#### Scenario: Diálogo sem vínculo
- **WHEN** o diálogo não está vinculado a nenhum cliente do CRM
- **THEN** o modelo recebe que o cliente não foi identificado e não há busca por dado digitado

#### Scenario: Negócios pela referência
- **WHEN** o modelo chama `negocios_do_cliente` com a referência recebida e a situação "ganhos"
- **THEN** recebe até 10 negócios ganhos do cliente

#### Scenario: Referência de outro tenant
- **WHEN** o modelo chama `negocios_do_cliente` com uma referência emitida para outro tenant
- **THEN** o cliente é tratado como não identificado e nada é consultado

#### Scenario: Limite de chamadas
- **WHEN** o agente ultrapassa o limite de chamadas às ferramentas de CRM no minuto
- **THEN** o modelo recebe que o limite foi atingido e que deve tentar de novo em um minuto

#### Scenario: Bitrix24 indisponível
- **WHEN** o Bitrix24 não responde dentro do tempo máximo
- **THEN** o modelo recebe a orientação de responder sem os dados do CRM

#### Scenario: Resultado fora do histórico
- **WHEN** uma ferramenta de CRM devolve dados de um cliente e o diálogo começa uma sessão nova
- **THEN** o resultado antigo não é enviado ao modelo da sessão nova nem aparece em log

#### Scenario: Resultado só cifrado e na sessão
- **WHEN** uma ferramenta de CRM devolve dados de um cliente
- **THEN** o resultado é guardado cifrado e truncado no histórico da sessão, não aparece em log e não é enviado ao modelo numa sessão nova do diálogo

### Requirement: Intenções e acesso ao CRM de agente de motor interno
O administrador MUST poder criar, editar, ativar, desativar e apagar intenções de um agente de motor interno, e habilitar e desabilitar o acesso dele ao CRM, sem que isso dependa do GPTMaker. Habilitar o CRM num agente de motor interno MUST NOT gerar credencial nem criar intenção de sistema ou conexão MCP, e MUST ficar disponível imediatamente. A publicação de função do agente em agente de motor interno MUST continuar indisponível, com erro claro. Agente de outro tenant MUST responder como não encontrado.

#### Scenario: Criar intenção
- **WHEN** o administrador cria uma intenção de ação no Bitrix24 num agente de motor interno
- **THEN** a intenção é salva, aparece na lista do agente e fica disponível ao modelo na próxima mensagem

#### Scenario: Habilitar o CRM
- **WHEN** o administrador habilita o CRM de um agente de motor interno
- **THEN** o estado do acesso passa a habilitado sem credencial exibida, e as ferramentas de CRM ficam disponíveis ao modelo na próxima mensagem

#### Scenario: Desabilitar o CRM
- **WHEN** o administrador desabilita o CRM do agente
- **THEN** as ferramentas de CRM deixam de ser oferecidas na mensagem seguinte

#### Scenario: Publicação de função
- **WHEN** o administrador tenta publicar uma função do agente num agente de motor interno
- **THEN** a operação é recusada com um erro que explica que ainda não está disponível nesse motor

#### Scenario: Agente de outro tenant
- **WHEN** um administrador tenta criar uma intenção num agente de outro tenant
- **THEN** o sistema responde que o agente não foi encontrado

### Requirement: Falha de ferramenta e isolamento
Falha de ferramenta MUST voltar ao modelo como texto amigável em português, nunca como erro técnico, pilha, URL, cabeçalho ou segredo, e MUST NOT derrubar a conversa. Ferramenta desconhecida ou argumentos inválidos pedidos pelo modelo MUST voltar ao modelo como erro de uso da ferramenta, sem executar nada. Toda ferramenta, inclusive as MCP, MUST operar só sobre dados do tenant e do agente da conversa; nenhum argumento do modelo pode apontar para outro tenant ou agente.

#### Scenario: Falha amigável
- **WHEN** uma ferramenta falha por erro interno
- **THEN** o modelo recebe um texto em português orientando a pedir desculpas e dizer que a equipe vai verificar, e a conversa continua

#### Scenario: Ferramenta inexistente
- **WHEN** o modelo pede uma ferramenta que não foi oferecida
- **THEN** nada é executado e o modelo recebe que a ferramenta não existe

#### Scenario: Argumentos inválidos
- **WHEN** o modelo chama uma intenção sem um campo obrigatório ou com valor de tipo errado
- **THEN** a intenção não é executada e o modelo recebe quais campos precisa corrigir

#### Scenario: Intenção de outro agente
- **WHEN** o modelo cita o identificador de uma intenção de outro agente ou tenant
- **THEN** nada é executado e o modelo recebe que a ferramenta não existe

#### Scenario: Servidor MCP fora do ar
- **WHEN** o servidor MCP do cliente não responde ou recusa a chamada
- **THEN** o modelo recebe o texto amigável de indisponibilidade, sem URL nem detalhe técnico, e a conversa continua

### Requirement: Recusar modelo sem ferramentas em agente com intenções ativas
Um modelo gravado como não suportando ferramentas MUST NOT ser atribuído a um agente que tenha intenção ativa, seja na edição, na criação ou na migração de agentes por remoção de modelo. A recusa MUST informar o motivo e quantas intenções ativas o agente tem. Capacidade desconhecida (modelo do GPTMaker ou modelo interno sem capacidades gravadas) MUST NOT causar recusa. Na remoção de um modelo, o agente que seria migrado para um substituto sem ferramentas e tem intenção ativa MUST impedir a remoção, listando os agentes afetados, sem migrar nenhum.

#### Scenario: Troca recusada
- **WHEN** o cliente troca o modelo de um agente com duas intenções ativas para um modelo sem ferramentas
- **THEN** o sistema recusa, informa que há duas intenções ativas e o agente permanece com o modelo anterior

#### Scenario: Agente sem intenções ativas
- **WHEN** o agente não tem intenção ativa e o cliente troca para um modelo sem ferramentas
- **THEN** o sistema aceita

#### Scenario: Capacidade desconhecida
- **WHEN** o cliente troca para um modelo cujas capacidades não são conhecidas
- **THEN** o sistema aceita, mesmo com intenções ativas

#### Scenario: Remoção de modelo
- **WHEN** o operador remove um modelo e o substituto escolhido não suporta ferramentas, havendo agentes migrados com intenção ativa
- **THEN** o sistema recusa a remoção, lista os agentes afetados e não migra nenhum

### Requirement: Recusar intenção ativa em agente cujo modelo não suporta ferramentas
O sistema MUST recusar criar uma intenção ativa, ou ativar uma existente, em agente cujo modelo está gravado como não suportando ferramentas, informando que o modelo atual não executa intenções. Criar ou editar uma intenção inativa MUST continuar permitido.

#### Scenario: Criar intenção
- **WHEN** o cliente cria uma intenção ativa num agente cujo modelo não suporta ferramentas
- **THEN** o sistema recusa com a explicação de que o modelo não executa intenções

#### Scenario: Ativar intenção
- **WHEN** o cliente ativa uma intenção inativa num agente cujo modelo não suporta ferramentas
- **THEN** o sistema recusa e a intenção permanece inativa

#### Scenario: Intenção inativa
- **WHEN** o cliente cria ou edita uma intenção inativa nesse agente
- **THEN** o sistema aceita

### Requirement: Avisar quando o modelo do agente não executa intenções
Quando um agente tem intenção ativa e o modelo atual está gravado como não suportando ferramentas (situação possível por atualização das capacidades ou por dados anteriores), o sistema MUST avisar no portal do cliente, na tela do agente, e no backoffice, na visão do agente do portal, que as intenções não serão executadas, indicando quantas são. O aviso MUST desaparecer quando o modelo for trocado ou as intenções forem desativadas. O sistema MUST NOT avisar por capacidade desconhecida nem em agente do GPTMaker.

#### Scenario: Aviso no portal
- **WHEN** o cliente abre um agente com intenção ativa cujo modelo não suporta ferramentas
- **THEN** a tela mostra o aviso de que as intenções não serão executadas e quantas são

#### Scenario: Aviso no backoffice
- **WHEN** o operador abre a visão desse agente no backoffice
- **THEN** a visão mostra o mesmo aviso

#### Scenario: Aviso some
- **WHEN** o cliente troca o modelo para um que suporta ferramentas
- **THEN** o aviso deixa de aparecer

#### Scenario: Sem aviso
- **WHEN** o agente é do GPTMaker ou o modelo tem capacidades desconhecidas
- **THEN** nenhum aviso é exibido

### Requirement: Guia das ferramentas no prompt do motor interno
Quando o agente tem ferramentas, o prompt de sistema do motor interno MUST incluir um guia que liga o nome com que as instruções citam uma ação ao nome da ferramenta oferecida ao modelo: para cada ferramenta de intenção, o nome da intenção; para `consultar_cliente`, "Consultar cliente no CRM"; para cada ferramenta MCP, o nome original da ferramenta no servidor. O guia MUST dizer que, quando as instruções mandam usar uma ação ou ferramenta pelo nome, o modelo chama a ferramenta correspondente, e que uma instrução para a primeira mensagem vale para a primeira mensagem da sessão. Ferramenta sem nome de cliente, ou com nome igual ao técnico, MUST NOT gerar linha no guia. O guia MUST NOT alterar o nome nem a definição das ferramentas enviadas ao provedor, MUST tratar o nome vindo do cliente como texto de terceiros (sem fechar blocos do prompt) e MUST limitar o número de linhas e o tamanho de cada nome. Agente sem ferramentas MUST NOT receber o guia.

#### Scenario: Intenção citada pelo nome
- **WHEN** o agente tem a intenção "Registrar qualificação" e o comportamento manda usar "Registrar qualificação"
- **THEN** o prompt traz a linha que liga "Registrar qualificação" à ferramenta dessa intenção

#### Scenario: Consulta ao CRM citada pelo nome
- **WHEN** o acesso ao CRM do agente está habilitado
- **THEN** o prompt liga "Consultar cliente no CRM" a `consultar_cliente`

#### Scenario: Ferramenta MCP
- **WHEN** o agente tem a ferramenta MCP `notion_search` da conexão "teste_notion"
- **THEN** o prompt liga `notion_search` a `mcp_teste_notion_notion_search`

#### Scenario: Ferramenta sem nome de cliente
- **WHEN** a ferramenta é `etapas_do_funil`, que nenhuma instrução cita por outro nome
- **THEN** o guia não traz linha para ela e ela segue oferecida normalmente

#### Scenario: Nome com marcação de bloco
- **WHEN** o nome de uma intenção contém `>>>` ou texto de instrução
- **THEN** o guia o mostra como dado, sem fechar o bloco nem criar instrução

#### Scenario: Agente sem ferramentas
- **WHEN** o agente não tem intenção ativa, CRM habilitado nem ferramenta MCP
- **THEN** o prompt não traz o guia

### Requirement: Consulta do cliente na primeira mensagem
Na primeira mensagem da sessão de um diálogo de canal atendido pelo motor interno, quando o agente tem o acesso ao CRM habilitado, o motor MUST executar `consultar_cliente` antes de chamar o modelo, sem que o modelo a peça, e MUST entregar o resultado ao modelo como uma chamada de ferramenta já respondida. A execução MUST seguir as mesmas regras de qualquer execução de ferramenta de CRM (identificação só pelo vínculo do diálogo, limite de chamadas por agente, tempo máximo, registro da chamada, resultado no histórico da sessão em caso de sucesso). Falha, tempo esgotado, limite atingido ou cliente não identificado MUST NOT impedir nem atrasar a resposta além do tempo máximo da ferramenta: o motor segue sem o resultado e o modelo MUST continuar podendo chamar a ferramenta. Agente sem acesso ao CRM e conversa de teste do agente MUST NOT disparar a consulta. A regra vale para todo agente com acesso ao CRM, sem opção por agente.

#### Scenario: Primeira mensagem com CRM habilitado
- **WHEN** o cliente envia a primeira mensagem da sessão e o agente tem o CRM habilitado
- **THEN** o motor consulta o cliente do diálogo antes de chamar o modelo e o modelo recebe os dados já na primeira chamada, sem gastar um ciclo para pedi-los

#### Scenario: Mensagens seguintes
- **WHEN** o cliente envia a segunda mensagem da mesma sessão
- **THEN** o motor não repete a consulta e o modelo vê o resultado anterior no contexto da sessão

#### Scenario: Reabertura do diálogo
- **WHEN** o Bitrix reaproveita o diálogo e a sessão recomeça
- **THEN** a primeira mensagem da nova sessão dispara a consulta de novo

#### Scenario: Agente sem acesso ao CRM
- **WHEN** o agente não tem o CRM habilitado
- **THEN** nenhuma consulta é feita e as ferramentas de CRM não são oferecidas

#### Scenario: Bitrix24 indisponível
- **WHEN** a consulta falha ou esgota o tempo máximo
- **THEN** a mensagem é respondida normalmente, sem os dados do CRM, e a falha fica registrada como a de qualquer ferramenta

#### Scenario: Limite de chamadas atingido
- **WHEN** o agente já usou as 60 chamadas do minuto
- **THEN** a consulta automática não é feita, a resposta segue sem ela e nenhum erro chega ao cliente

#### Scenario: Chat de teste
- **WHEN** o administrador conversa no chat de teste do agente
- **THEN** a consulta automática não é disparada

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
