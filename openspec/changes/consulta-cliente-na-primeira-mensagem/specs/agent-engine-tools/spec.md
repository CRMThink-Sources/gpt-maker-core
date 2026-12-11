## ADDED Requirements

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
