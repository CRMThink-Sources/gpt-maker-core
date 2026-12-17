# Proposal

## Why

Cliente de WhatsApp costuma quebrar uma ideia em várias mensagens seguidas ("e-mail" e, dois segundos depois, "1234"). Hoje cada mensagem vira uma chamada ao motor e uma resposta, então o agente responde à primeira sem ver a segunda e depois repete a pergunta já respondida (staging, 09/12: pediu o contrato que o cliente acabara de mandar). Além de confundir o cliente, cada resposta extra é um débito de créditos.

## What Changes

- O webhook do canal passa a **juntar as mensagens do mesmo diálogo** que chegam em sequência: espera uma janela curta sem mensagem nova (padrão 3 s) e só então entrega **uma** mensagem ao worker, com os textos unidos (um por linha).
- Teto de espera: o lote fecha no máximo 10 s depois da primeira mensagem, mesmo que o cliente continue digitando.
- Duas variáveis de ambiente: `CHANNEL_DEBOUNCE_MS` (padrão `3000`; `0` desliga e mantém o comportamento atual) e `CHANNEL_DEBOUNCE_MAX_MS` (padrão `10000`).
- Gate (humano, fora do horário, sem crédito), motor, débito e resposta seguem iguais e passam a ver uma mensagem só: **um débito por lote**.
- Sem opção por agente nesta mudança: a janela é a mesma para todos.

## Capabilities

### New Capabilities
- `inbound-message-batching`: junção das mensagens seguidas do cliente num diálogo antes de chamar o motor (janela, teto, anexos, falhas).

### Modified Capabilities

## Impact

- `backend/src/modules/channel/` (`bot-events.service.ts`, `inbound.consumer.ts`, novo agrupador, `inbound-message.ts`), `backend/src/shared/messaging/` (topologia da fila de espera do lote) e `backend/src/config/env.ts`.
- Redis: lista por diálogo com TTL. Sem migration e sem mudança de contrato nem de frontend.
- Toda resposta do canal passa a demorar a janela a mais (3 s por padrão).
