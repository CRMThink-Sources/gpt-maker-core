# agent-admin-view Specification

## Purpose

Permite ao operador do backoffice consultar, sem alterar nada, como o agente de um cliente está preenchido e quanto ele consome e rende, com rastro de quem leu o conteúdo.

## Requirements

### Requirement: Ficha do agente no backoffice
O sistema MUST oferecer a qualquer operador autenticado do backoffice uma página somente leitura do agente de um tenant, aberta a partir da lista de agentes do tenant. A ficha MUST mostrar nome, tipo, motor, modelo, status e motivo de inatividade, comportamento, perfil (cargo, site e descrição), horário de funcionamento com mensagem e transferência fora do horário, e as demais configurações. A página MUST NOT oferecer nenhuma ação que altere o agente. Agente inexistente, removido ou de outro tenant MUST responder como não encontrado.

#### Scenario: Abrir a ficha
- **WHEN** um operador abre um agente pela lista de agentes do tenant
- **THEN** a página mostra a configuração do agente sem nenhum controle de edição

#### Scenario: Agente de outro tenant
- **WHEN** a ficha é pedida com um agente que não pertence ao tenant da rota
- **THEN** a resposta é "não encontrado" e nenhum dado do agente é exposto

#### Scenario: Agente sem espelho no GPTMaker
- **WHEN** o agente é de motor interno
- **THEN** a ficha é exibida normalmente, sem link para o GPTMaker

### Requirement: Conteúdo treinado do agente
A ficha MUST listar os treinamentos do agente (tipo, estado, tags e expiração), suas intenções e suas funções. O texto integral de documentos MUST NOT ser devolvido. Treinamentos removidos MUST NOT aparecer.

#### Scenario: Listar o que o agente aprendeu
- **WHEN** o operador abre a aba de conteúdo treinado
- **THEN** vê cada treinamento com tipo, estado, tags e expiração, e as intenções e funções do agente

#### Scenario: Documento extenso
- **WHEN** o agente tem um treinamento de documento
- **THEN** a aba mostra o nome e o tipo do documento, sem o texto extraído

### Requirement: Auditoria da leitura do conteúdo
Cada abertura da ficha com o conteúdo do agente MUST gravar na auditoria do backoffice a ação `agent.view`, com o operador, o tenant e o agente, sem copiar o conteúdo lido. Se a auditoria não puder ser gravada, o sistema MUST NOT entregar a ficha. A tela de Auditoria MUST exibir a ação com rótulo legível.

#### Scenario: Leitura registrada
- **WHEN** um operador abre a ficha de um agente
- **THEN** a auditoria passa a conter um registro `agent.view` com esse operador, tenant e agente

#### Scenario: Falha ao auditar
- **WHEN** a gravação da auditoria falha na abertura da ficha
- **THEN** a resposta é um erro e nenhum conteúdo do agente é entregue

#### Scenario: Consulta de uso não audita
- **WHEN** o operador consulta apenas o uso e custo do agente
- **THEN** nenhum registro `agent.view` é criado, porque a resposta não traz conteúdo do cliente

### Requirement: Uso, custo e margem do agente
O sistema MUST mostrar, para um período escolhido, por dia e em total: respostas, tokens de entrada e de saída, custo estimado (USD e BRL), créditos debitados e margem (valor dos créditos debitados menos o custo estimado, pelo câmbio e valor do crédito vigentes). Conversas reais e testes do agente MUST ser separados. Para agente cujo motor não mede uso (GPTMaker), o sistema MUST informar que não há medição em vez de exibir zeros.

#### Scenario: Margem de agente interno
- **WHEN** o operador consulta o uso de um agente interno que respondeu mensagens no período
- **THEN** vê por dia as respostas, os tokens, o custo estimado, os créditos debitados e a margem

#### Scenario: Teste separado de conversa real
- **WHEN** o agente teve respostas de teste e de conversa real no período
- **THEN** os dois grupos aparecem separados e a margem considera só a conversa real

#### Scenario: Agente do GPTMaker
- **WHEN** o operador consulta o uso de um agente do motor GPTMaker
- **THEN** a aba informa que não há medição para esse motor

#### Scenario: Período sem uso
- **WHEN** o agente não respondeu nada no período
- **THEN** a aba mostra o período vazio, não um erro

### Requirement: Chamadas de ferramenta do agente
A ficha do agente no backoffice MUST ter uma aba somente leitura com as chamadas de ferramenta do agente de motor interno. A aba MUST mostrar, para o período escolhido, um resumo por origem (Bitrix24, API do cliente, CRM, desconhecida) e resultado, e a lista das chamadas mais recentes com data, origem, nome da ferramenta, resultado, duração, origem da conversa (real ou teste) e chave da mensagem. MUST ser possível filtrar por origem da ferramenta, resultado, origem da conversa e período, e a lista MUST ser paginada. A resposta MUST informar o prazo de guarda dos registros, e a aba MUST avisar quando o período começa antes dele. A aba MUST NOT mostrar argumentos, retorno, texto de conversa nem dados do cliente final, e MUST NOT oferecer ação que altere algo. Agente de outro tenant, inexistente ou removido MUST responder como não encontrado. Para agente do motor GPTMaker, a aba MUST informar que não há registro de ferramentas para esse motor, em vez de exibir uma lista vazia.

#### Scenario: Conferir se o agente chamou a ferramenta
- **WHEN** o operador abre a aba de um agente interno que registrou uma qualificação no Bitrix24 numa conversa real
- **THEN** vê a chamada com origem Bitrix24, resultado de sucesso, duração e data, sem o conteúdo da conversa

#### Scenario: Filtrar falhas
- **WHEN** o operador filtra por resultado de falha no período
- **THEN** a lista e o resumo mostram só as chamadas que falharam

#### Scenario: Conversa real separada do teste
- **WHEN** o agente teve chamadas em teste e em conversa real
- **THEN** cada chamada indica sua origem e o operador pode filtrar por ela

#### Scenario: Agente de outro tenant
- **WHEN** as chamadas são pedidas com um agente que não pertence ao tenant da rota
- **THEN** a resposta é "não encontrado" e nenhum dado é exposto

#### Scenario: Agente do GPTMaker
- **WHEN** o operador abre a aba de um agente do motor GPTMaker
- **THEN** a aba informa que não há registro de ferramentas para esse motor

#### Scenario: Período além da retenção
- **WHEN** o período escolhido começa antes do prazo em que os registros são guardados
- **THEN** a aba mostra o prazo de guarda e avisa que o que veio antes dele não aparece, para não parecer "sem chamadas"

#### Scenario: Período sem chamadas
- **WHEN** o agente não executou nenhuma ferramenta no período
- **THEN** a aba mostra o período vazio, não um erro

### Requirement: Consulta das chamadas não audita
A consulta das chamadas de ferramenta MUST NOT gravar `agent.view`, pois a resposta não traz conteúdo do cliente, como já ocorre com a consulta de uso e custo. O nome da ferramenta é o texto que o próprio cliente deu à intenção (ou o nome fixo de uma ferramenta de CRM) e MUST ser o único texto livre exibido.

#### Scenario: Abrir a aba de chamadas
- **WHEN** o operador consulta as chamadas de ferramenta de um agente
- **THEN** nenhum registro `agent.view` é criado
