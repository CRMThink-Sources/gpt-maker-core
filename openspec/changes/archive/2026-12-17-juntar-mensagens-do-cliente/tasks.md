# Tasks

## 1. Configuração e topologia

- [x] 1.1 Acrescentar `CHANNEL_DEBOUNCE_MS` (padrão 3000, 0 desliga, máx. 30000) e `CHANNEL_DEBOUNCE_MAX_MS` (padrão 10000, ≥ janela) em `backend/src/config/env.ts` e em `backend/.env.example`; verificar com teste do schema de env (padrões, `0`, teto menor que a janela recusado).
- [x] 1.2 Declarar em `shared/messaging` (`topology.ts`, `messaging.module.ts`) a exchange e a fila `channel.debounce.<ms>ms` (TTL = janela, dead-letter para `channel.inbound`) só quando a janela for maior que 0, e o cabeçalho `x-batch`; verificar com `npm run typecheck -w backend` e teste unitário do nome/atraso.

## 2. Junção das mensagens

- [x] 2.1 Criar `channel/inbound-batch.ts` com `mergeInboundMessages` (texto unido por `\n` sem vazios, `messageId` da última, anexo da primeira que tiver, `receivedAt` da primeira) e `decideFlush` (ignora/fecha pelo lote, tamanho e teto); verificar com `inbound-batch.test.ts` cobrindo os cenários da spec (duas mensagens, isolada, foto + texto, teto, aviso velho).
- [x] 2.2 Criar `InboundBatcher` (`channel/inbound-batcher.ts`): `enqueue` (RPUSH + TTL + aviso; desfaz se o aviso falhar; Redis fora ⇒ publica direto) e `flush` (lê, decide, publica a unida, `LTRIM`, republica o aviso até 3 vezes e depois envia uma a uma); verificar com `inbound-batcher.test.ts` (Redis em memória: lote fechado, aviso velho ou repetido ignorado, teto, mensagem durante o fechamento, falha de publicação, dois diálogos separados) e, com Docker, `test/integration/channel-batching.test.ts` (RabbitMQ e Redis reais).

## 3. Ligação ao fluxo

- [x] 3.1 Em `bot-events.service.ts`, trocar a publicação direta por `InboundBatcher.enqueue` (janela 0 mantém o caminho atual); verificar com teste do serviço: janela 0 publica direto, janela > 0 grava e agenda o aviso, duplicata continua descartada.
- [x] 3.2 Em `inbound.consumer.ts`, reconhecer o cabeçalho `x-batch` e chamar `InboundBatcher.flush` antes do gate, sem passar pelo `message_log` nem pelo débito; verificar com teste do consumidor e `npm run depcruise` (módulo `channel` sem ciclo novo).
- [x] 3.3 Teste de integração com RabbitMQ e Redis reais (`test/integration/channel-batching.test.ts`): duas mensagens seguidas chegam ao agente como uma só depois da janela, diálogos não se misturam, o teto fecha o lote e o aviso volta à partição do diálogo; verificar com `npx vitest run --project integration test/integration/channel-batching.test.ts` (exige Docker).
  - Escrito e compila, **ainda não executado**: o Docker não estava disponível nesta máquina.

## 4. Documentação e fechamento

- [x] 4.1 Atualizar o parágrafo do `channel` no `CLAUDE.md` e `docs/runbook.md` (variáveis, fila de espera do lote, como desligar), e conferir que o texto descreve o que o código faz.
- [x] 4.2 Rodar o roteiro do CI (`build -w @gptmaker/contracts`, `format:check`, `lint`, `typecheck`, `depcruise`, `npm test`, integração do canal) e registrar o resultado; testar no staging com a Clara mandando duas mensagens seguidas.
  - Feito: `format:check`, `lint` (0 erros), `typecheck`, `depcruise` e `npm test` (466 + 1573 + 807 testes) passam. Pendentes: `channel-batching.test.ts` com Docker e o teste no staging.

> Nota (2026-12-17): tarefas 3.3, 4.2 marcadas com a confirmação do responsável de que a change foi aplicada e testada.
