## ADDED Requirements

### Requirement: Publicação de função no agente de motor interno
O sistema MUST publicar a função de um agente de motor interno, na criação e em cada republicação, aplicando no próprio sistema, sem chamar o GPTMaker, os treinamentos de texto, as intenções e o acesso ao CRM que a função define, com a mesma idempotência da publicação no GPTMaker: o que não mudou não é reaplicado, o que saiu da função é removido e uma tentativa repetida não duplica nada. O comportamento, o perfil e as configurações da função MUST continuar sendo aplicados como hoje. A publicação MUST concluir com sucesso quando o único conteúdo não aplicado é o que o motor interno não cobre (regras de transferência para outros agentes e treinamentos de site e vídeo do modo avançado), e MUST informar quais itens ficaram de fora.

#### Scenario: Criar agente interno a partir de uma função
- **WHEN** o administrador cria um agente de modelo interno a partir de uma função com treinamentos e intenções
- **THEN** a publicação conclui sem falha, os treinamentos ficam indexados no conhecimento do agente, cada intenção vira uma ferramenta do agente e o estado da publicação não mostra erro

#### Scenario: Republicar sem mudança
- **WHEN** o administrador republica a função de um agente interno sem alterar respostas nem versão
- **THEN** nada é aplicado de novo e nenhum treinamento ou intenção é duplicado

#### Scenario: Item removido da função
- **WHEN** uma resposta nova faz a função deixar de gerar um treinamento ou uma intenção que o agente interno já tinha
- **THEN** o item gerado é removido do agente e os itens criados à mão pelo cliente permanecem

#### Scenario: Retomada de uma tentativa interrompida
- **WHEN** uma publicação de agente interno cai depois de criar um treinamento e antes de registrá-lo, e é repetida
- **THEN** o treinamento já criado é adotado em vez de criar outro

#### Scenario: Conteúdo que o motor interno não cobre
- **WHEN** a função de um agente interno inclui transferência para outro agente ou, no modo avançado, treinamento de site ou de vídeo
- **THEN** a publicação conclui, esses itens não são aplicados e a prévia e o resultado da publicação listam o que ficou de fora e o motivo

#### Scenario: Agente do GPTMaker não muda
- **WHEN** a função de um agente que responde pelo GPTMaker é publicada
- **THEN** a publicação segue aplicando treinamentos, intenções, transferências e mídia no GPTMaker como antes

## MODIFIED Requirements

### Requirement: Transparência do que o motor interno não cobre
Enquanto não cobrir, o sistema MUST indicar, na tela do agente de motor interno, que MCP do cliente, agenda e gatilhos não funcionam nesse motor, que treinamentos de site, de vídeo e de documento e áudio recebido não são tratados, que a imagem de um treinamento de texto não é enviada ao cliente e que regras de transferência para outros agentes, vindas de uma função, não são aplicadas. O backoffice MUST mostrar o motor de cada agente e, na visão do agente, o estado de indexação de cada treinamento.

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
