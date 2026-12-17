## ADDED Requirements

### Requirement: Consulta de conhecimento com contexto da conversa
Quando a mensagem do cliente é curta, o motor interno MUST montar a consulta à base de conhecimento com a última pergunta do agente na sessão atual somada à mensagem do cliente, para que respostas curtas e perguntas de continuação encontrem os trechos certos. Mensagens longas MUST ser consultadas como estão, sem contexto. A pergunta do agente MUST ser limitada em tamanho, MUST vir só da sessão atual do diálogo e o custo do embedding continua medido como uso do motor. A consulta nunca MUST ir a log.

#### Scenario: Resposta curta a uma pergunta do agente
- **WHEN** o agente perguntou "Qual o valor médio da sua conta de luz?" e o cliente responde "R$ 3.000"
- **THEN** a busca usa a pergunta do agente junto da resposta do cliente

#### Scenario: Mensagem longa
- **WHEN** o cliente envia uma mensagem com mais texto que o limite de mensagem curta
- **THEN** a busca usa só o texto da mensagem

#### Scenario: Primeira mensagem da sessão
- **WHEN** não há pergunta anterior do agente na sessão atual
- **THEN** a busca usa só a mensagem do cliente

#### Scenario: Pergunta de uma sessão anterior
- **WHEN** a última mensagem do agente é anterior ao início da sessão atual do diálogo
- **THEN** ela não entra na consulta

### Requirement: Resultado da busca de conhecimento gravado no rastro
O motor interno MUST gravar, junto do rastro de cada resposta de conversa real, o resultado da busca de conhecimento: o limite de distância usado, a menor distância encontrada e, quando nenhum trecho foi usado, o motivo (`ABOVE_LIMIT` quando o mais próximo passou do limite, `NONE_INDEXED` quando o agente não tem trecho indexado e válido, `FAILED` quando a busca falhou, `NO_TEXT` quando não havia texto para buscar). O registro MUST NOT conter texto de cliente nem de treinamento. Respostas sem esse registro (anteriores ao recurso) MUST continuar legíveis. A falha de gravar MUST NOT afetar a resposta.

#### Scenario: Trecho acima do limite
- **WHEN** o trecho mais próximo tem distância 0,68 e o limite é 0,6
- **THEN** o rastro registra o motivo `ABOVE_LIMIT`, a menor distância 0,68 e o limite 0,6

#### Scenario: Agente sem base indexada
- **WHEN** o agente não tem nenhum trecho indexado e válido
- **THEN** o rastro registra o motivo `NONE_INDEXED`

#### Scenario: Busca com falha
- **WHEN** a geração do embedding ou a consulta ao banco falha
- **THEN** a resposta segue sem trechos e o rastro registra `FAILED`

#### Scenario: Imagem sem legenda
- **WHEN** o cliente envia só uma imagem
- **THEN** o rastro registra `NO_TEXT`

#### Scenario: Busca com trechos
- **WHEN** ao menos um trecho ficou dentro do limite
- **THEN** o rastro registra o limite e a menor distância, sem motivo de vazio

#### Scenario: Resposta anterior ao recurso
- **WHEN** a resposta foi gravada antes desta mudança
- **THEN** o rastro é lido normalmente, sem o resultado da busca
