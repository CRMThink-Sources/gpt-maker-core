## ADDED Requirements

### Requirement: Prompt enviado gravado no rastro da resposta
O motor interno MUST gravar, junto do rastro de cada resposta de conversa real, o prompt de sistema exatamente como foi enviado ao modelo, o modelo, o limite de tokens de saída, a quantidade de mensagens de histórico enviadas e os nomes das ferramentas oferecidas. O prompt MUST ficar cifrado em repouso, truncado num limite de caracteres (com indicação de que foi cortado) e com a mesma retenção do histórico, sendo apagado junto com a mensagem do agente. Gravar o prompt MUST NOT atrasar nem derrubar a resposta ao cliente: uma falha vira registro técnico sem o conteúdo. O teste do agente MUST NOT gravar o prompt.

#### Scenario: Resposta de conversa real
- **WHEN** o agente de motor interno responde uma mensagem de um cliente
- **THEN** o rastro da resposta passa a ter o prompt enviado, o modelo, o limite de saída, o tamanho do histórico e os nomes das ferramentas oferecidas

#### Scenario: Prompt como foi enviado
- **WHEN** o comportamento do agente é republicado depois de uma resposta
- **THEN** o prompt gravado naquela resposta continua sendo o que foi enviado na hora, sem refletir a republicação

#### Scenario: Prompt acima do limite
- **WHEN** o prompt de sistema passa do limite de caracteres do rastro
- **THEN** é gravado cortado no limite e marcado como truncado

#### Scenario: Falha ao gravar
- **WHEN** a gravação do prompt falha
- **THEN** a resposta é entregue ao cliente normalmente e a falha fica só em registro técnico, sem o conteúdo

#### Scenario: Teste do agente
- **WHEN** o administrador conversa com o agente na tela de teste
- **THEN** nenhum prompt é gravado

#### Scenario: Retenção
- **WHEN** o job de retenção apaga as mensagens mais antigas que o prazo do histórico
- **THEN** o prompt gravado dessas respostas é apagado junto
