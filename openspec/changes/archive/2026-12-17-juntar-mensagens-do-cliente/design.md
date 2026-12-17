# Design

## Context

Hoje o webhook `/bitrix/bots/events` (`bot-events.service.ts`) publica cada mensagem em `channel.inbound` (consistent hash pelo diálogo, um consumidor por partição, uma mensagem por vez). O `InboundConsumer` aplica o gate, chama o motor (`ConversationService.ask`) e publica a resposta. Falhas voltam por filas de espera por atraso (`channel.retry.<ms>ms`, TTL + dead-letter para `channel.inbound` sem trocar a routing key), então a mensagem retorna à mesma partição. Ver proposal.md - Why.

## Goals / Non-Goals

**Goals:**
- Uma chamada ao motor, uma resposta e um débito por rajada de mensagens do mesmo diálogo.
- Funcionar com várias instâncias da API e reinício sem perder mensagem.
- Desligável por configuração, sem migration nem mudança de contrato.

**Non-Goals:**
- Configuração por agente, indicador de "digitando" ou janela adaptativa.
- Juntar mensagem que chega enquanto o agente já está respondendo ao lote anterior: ela forma o próximo lote.
- Juntar mais de um anexo (o motor segue com uma mídia por chamada).

## Decisions

**D1. A espera acontece numa fila de espera, não num `sleep` nem em memória.** O webhook grava a mensagem numa lista Redis do diálogo e publica um *aviso de fechamento* numa fila `channel.debounce.<ms>ms` (TTL = janela, dead-letter para `channel.inbound`, mesmo molde das retentativas, com o atraso no nome). Alternativas: `sleep` no consumidor (trava a partição e os outros diálogos dela); timer em memória na API (perde-se no deploy e não funciona com mais de uma instância); plugin de mensagem atrasada (não está instalado).

**D2. O aviso volta pela partição do diálogo.** Como a routing key é a chave do diálogo, o aviso é consumido pelo mesmo consumidor que processa as mensagens dele, uma por vez. Dois avisos do mesmo diálogo nunca fecham ao mesmo tempo, então não há corrida no fechamento.

**D3. Quem fecha o lote: o último aviso.** Cada mensagem recebe um número de sequência do diálogo (`INCR`, que não depende da posição na lista) e entra na lista junto com ele; o aviso leva esse número. Ao receber o aviso, o worker lê a lista:
- lista vazia ⇒ aviso velho, ignora;
- sequência do aviso == a da última mensagem ⇒ ficou quieto, fecha;
- sequência diferente ⇒ há aviso mais novo a caminho, ignora, **exceto** se a primeira mensagem da lista já tem `CHANNEL_DEBOUNCE_MAX_MS` ou mais (teto), caso em que fecha.
O teto vale, portanto, até uma janela depois do limite configurado (o aviso da última mensagem chega uma janela depois dela). Mensagem que chegar enquanto o lote é fechado fica na lista com o seu próprio aviso e forma o lote seguinte (por isso a sequência, e não o tamanho da lista, identifica o aviso).

**D4. A mensagem unida é uma `InboundMessage` comum.** Função pura `mergeInboundMessages`: texto das mensagens não vazias unido com `\n`, na ordem de chegada; `messageId` da última (chaves de deduplicação, resposta guardada e marcador de envio já são por `messageIdOf`); `params` da primeira mensagem com anexo (senão os da última); demais campos da última; `receivedAt` da primeira. Entra de novo em `channel.inbound` e passa pelo caminho normal (gate, motor, retentativas, DLQ), sem cabeçalho de lote.

**D5. Publicar antes de apagar.** O fechamento publica a mensagem unida e só então remove da lista (`LTRIM`) as mensagens lidas. Se a publicação falhar, a lista permanece e o aviso é republicado na fila de espera, até 3 vezes; esgotadas, as mensagens seguem **uma a uma** (comportamento de hoje). Aviso entregue duas vezes (publicou e caiu antes do `LTRIM`) gera a mesma `messageId`, e o marcador de envio já impede resposta duplicada.

**D6. Degradação sem perda.** Redis fora ou `CHANNEL_DEBOUNCE_MS=0` ⇒ o webhook publica a mensagem direto, como hoje. Se o aviso não puder ser publicado, a mensagem é retirada da lista, a chave de deduplicação é apagada e o erro sobe (o Bitrix reenvia), igual ao tratamento atual da fila fora do ar. A lista tem TTL de 1 h como proteção.

**D7. Configuração global.** `CHANNEL_DEBOUNCE_MS` (padrão 3000, `0` desliga, máx. 30000) e `CHANNEL_DEBOUNCE_MAX_MS` (padrão 10000, nunca menor que a janela). Trocar a janela cria uma fila nova (o atraso está no nome), sem colidir com o TTL da anterior.

## Risks / Trade-offs

- [Toda resposta demora a janela a mais] → padrão curto (3 s), configurável e desligável.
- [Mensagem presa na lista se o aviso se perder] → publicar o aviso logo após gravar, desfazer a gravação se ele falhar, TTL da lista, e fila durável.
- [Aviso fora de ordem ou duplicado] → decisão por lote e tamanho (D3) e marcador de envio por `messageId` (D5).
- [Mensagem de atendimento humano espera a janela antes de ser descartada] → inofensivo; o gate decide sobre o lote.
- [Lote muito grande ao motor] → o teto de 10 s limita o tamanho na prática; o motor já corta histórico e entrada.
