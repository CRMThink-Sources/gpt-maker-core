# inbound-message-batching Specification

## Purpose
Garante que mensagens que o cliente manda em sequência no mesmo diálogo cheguem ao agente como uma só, para que o agente responda uma única vez e com o contexto completo.

## Requirements

### Requirement: Mensagens seguidas viram uma só
O sistema SHALL, quando a janela de junção estiver ligada, esperar que o diálogo fique sem mensagem nova por `CHANNEL_DEBOUNCE_MS` e então entregar ao agente **uma** mensagem cujo texto é o das mensagens recebidas, na ordem, separadas por quebra de linha. O agente SHALL responder uma vez a esse conjunto.

#### Scenario: Duas mensagens dentro da janela
- **WHEN** o cliente envia "joaovitor@crmthink.com.br" e, 1 s depois, "1234" no mesmo diálogo
- **THEN** o agente recebe uma mensagem com os dois textos em linhas separadas e envia uma única resposta

#### Scenario: Mensagem isolada
- **WHEN** o cliente envia uma mensagem e nenhuma outra chega durante a janela
- **THEN** o agente recebe essa mensagem, sem alteração de texto, ao fim da janela

#### Scenario: Diálogos diferentes não se misturam
- **WHEN** dois diálogos (ou dois portais) recebem mensagens ao mesmo tempo
- **THEN** cada diálogo é juntado separadamente e nenhum texto passa de um para o outro

### Requirement: Teto de espera
O sistema SHALL fechar o lote quando a primeira mensagem dele completar `CHANNEL_DEBOUNCE_MAX_MS` (com tolerância de uma janela), mesmo que continuem chegando mensagens.

#### Scenario: Cliente que não para de escrever
- **WHEN** chegam mensagens a cada 2 s, sem pausa, por mais de 10 s
- **THEN** o lote é entregue ao agente ao atingir o teto e as mensagens seguintes formam um novo lote

### Requirement: Janela desligável
O sistema SHALL manter o comportamento de uma resposta por mensagem quando `CHANNEL_DEBOUNCE_MS` for `0`.

#### Scenario: Junção desligada
- **WHEN** `CHANNEL_DEBOUNCE_MS` é `0` e o cliente envia duas mensagens seguidas
- **THEN** cada mensagem segue ao agente imediatamente e gera a sua resposta

### Requirement: Anexos no lote
O sistema SHALL manter o limite de uma mídia por chamada ao agente: o lote leva o anexo da primeira mensagem que tiver um, e os textos de todas as mensagens seguem juntos.

#### Scenario: Foto seguida de texto
- **WHEN** o cliente envia uma foto e, logo depois, "essa é a tela do erro"
- **THEN** o agente recebe a foto e o texto numa única mensagem

### Requirement: Uma entrega, um débito
O sistema SHALL tratar o lote como uma mensagem para o gate (atendimento humano, fora do horário, sem crédito), a resposta e o débito de créditos, e SHALL registrar uma única resposta e um único débito por lote.

#### Scenario: Lote de três mensagens
- **WHEN** três mensagens são juntadas e o agente responde
- **THEN** há um débito de créditos e uma resposta publicada no diálogo

### Requirement: Nenhuma mensagem se perde
O sistema SHALL entregar ao agente toda mensagem aceita pelo webhook. Se a junção não puder ser feita (Redis ou fila indisponíveis), a mensagem SHALL seguir sem espera, como hoje; se o lote não puder ser entregue depois de tentativas, as mensagens SHALL seguir uma a uma.

#### Scenario: Redis indisponível
- **WHEN** o webhook recebe uma mensagem e o Redis não responde
- **THEN** a mensagem é publicada para o agente imediatamente, sem junção

#### Scenario: Falha ao entregar o lote
- **WHEN** a entrega do lote falha em todas as tentativas
- **THEN** cada mensagem do lote é publicada separadamente para o agente
