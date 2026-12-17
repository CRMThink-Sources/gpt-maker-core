# engine-call-trace Specification

## Purpose
Registro das chamadas ao modelo e das falhas do motor interno, para diagnóstico.

## Requirements

### Requirement: Rodadas de chamada ao modelo no rastro da resposta
Cada resposta do motor interno MUST gravar, junto do rastro, uma lista com uma entrada por chamada feita ao provedor do modelo, na ordem: `finishReason`, tokens de entrada e saída, duração, número de ferramentas pedidas e a etapa (`first`, `tool_followup`, `retry`, `retry_nudge` ou `plan_b`). As entradas MUST NOT conter texto da conversa, argumentos nem retorno de ferramenta. O backoffice MUST ver as rodadas na janela do rastro, em seção própria; o portal MUST NOT receber tokens nem as rodadas. Resposta anterior ao recurso MUST ser mostrada como sem rodadas gravadas, sem zerar números.

#### Scenario: Resposta com ferramenta e nova tentativa
- **WHEN** o modelo pede uma ferramenta, responde vazio e responde com texto na nova tentativa
- **THEN** o rastro tem três rodadas (`first`, `tool_followup`, `retry_nudge`) com `finishReason` e tokens de cada uma, e o backoffice as vê na seção "Chamadas ao modelo"

#### Scenario: Resposta neutra
- **WHEN** a resposta foi a neutra por vazio depois de ferramenta
- **THEN** a última rodada tem a etapa `plan_b`

#### Scenario: Portal
- **WHEN** o usuário do portal abre o rastro de uma resposta
- **THEN** não vê tokens nem a seção de chamadas ao modelo

#### Scenario: Resposta antiga
- **WHEN** o rastro é anterior ao recurso
- **THEN** a seção diz que as chamadas ao modelo não foram gravadas, sem mostrar zeros

### Requirement: Registro de falha de resposta do motor interno
Quando o motor interno não consegue responder a uma mensagem do cliente, o sistema MUST gravar sem esperar um registro único por mensagem de entrada com o motivo (`EMPTY_RESPONSE`, `PROVIDER_UNAVAILABLE`, `PROVIDER_REJECTED`, `TOOL_ROUNDS_EXCEEDED`, `NOT_CONFIGURED` ou `UNKNOWN`), o número de tentativas, as rodadas e, das ferramentas que rodaram, só o tipo, o nome, o resultado e a duração. O registro MUST NOT conter texto da conversa, argumentos, retorno de ferramenta nem a mensagem de erro do provedor. Cada nova tentativa da mesma mensagem MUST atualizar o mesmo registro. A falha ao gravar MUST NOT mudar o tratamento da falha da mensagem. Limite de custo e áudio ignorado MUST NOT gerar registro.

#### Scenario: Resposta vazia sem ferramenta
- **WHEN** o modelo responde vazio duas vezes e a mensagem segue para a DLQ
- **THEN** existe um registro com motivo `EMPTY_RESPONSE`, duas rodadas e nenhuma ferramenta

#### Scenario: Novas tentativas da mesma mensagem
- **WHEN** o provedor fica indisponível e o consumidor tenta a mensagem três vezes
- **THEN** há um só registro, com `attempts` igual a 3

#### Scenario: Erro do provedor
- **WHEN** o provedor recusa a requisição com uma mensagem de erro
- **THEN** o registro guarda o código do motivo e nunca o texto do erro

#### Scenario: Retenção
- **WHEN** o registro passa do período de retenção do histórico
- **THEN** o job de retenção o apaga

### Requirement: Marca de transferência por falha
Quando o canal transfere o diálogo ao operador por falha de entrega de uma mensagem, o registro de falha dessa mensagem MUST passar a indicar que houve transferência e quando. O canal MUST usar a porta exportada pelo módulo do motor, sem acessar o interior dele. Se o registro ainda não existir, a marca MUST criá-lo com motivo `UNKNOWN`.

#### Scenario: Transferência depois da DLQ
- **WHEN** o `DeliveryFailureHandler` transfere o diálogo da mensagem que falhou
- **THEN** o registro da falha fica com `handedOff` verdadeiro e o horário

#### Scenario: Transferência sem registro prévio
- **WHEN** a transferência acontece e não há registro de falha da mensagem
- **THEN** a marca não cria registro e a transferência segue normalmente

### Requirement: Falhas na lista de mensagens do diálogo
A lista de mensagens de um diálogo MUST incluir cada falha de resposta no ponto do tempo em que ocorreu, em lista própria (`failures`), separada das mensagens. O portal MUST receber o item com a categoria do motivo e se houve transferência; o backoffice MUST receber o código do motivo, as rodadas e as ferramentas da falha, na mesma chamada já auditada (`agent.chats.view`, gravada antes de responder). Um diálogo sem falhas MUST ser listado como antes.

#### Scenario: Aviso no portal
- **WHEN** uma mensagem do cliente falhou e o diálogo foi transferido
- **THEN** a tela do portal mostra, depois da mensagem do cliente, o aviso de que a resposta falhou e o diálogo foi para o atendente, sem detalhe técnico

#### Scenario: Detalhe no backoffice
- **WHEN** o operador abre a falha na aba de conversas do backoffice
- **THEN** vê o código do motivo, as rodadas e as ferramentas que rodaram, e a auditoria `agent.chats.view` foi gravada antes

#### Scenario: Outro tenant
- **WHEN** alguém de outro tenant pede as mensagens do diálogo
- **THEN** recebe 404 e nenhuma falha é exposta

#### Scenario: Diálogo sem falhas
- **WHEN** o diálogo não teve falha
- **THEN** a lista vem sem itens de falha
