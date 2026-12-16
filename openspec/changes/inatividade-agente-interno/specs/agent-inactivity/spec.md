# agent-inactivity Specification

## Purpose

Permite que o cliente defina, por agente de motor interno, o que acontece quando o cliente final para de responder: depois de N minutos de silêncio o agente envia uma mensagem ou transfere a conversa para um atendente.

## ADDED Requirements

### Requirement: Configurar os degraus de inatividade
O sistema MUST permitir a quem gerencia agentes de motor interno definir, por agente, de zero a três degraus de inatividade. Cada degrau MUST ter um prazo em minutos inteiros (de 1 a 1.440) e uma ação: `enviar mensagem`, com um texto de 1 a 1.000 caracteres, ou `transferir` para atendente. Os prazos MUST ser estritamente crescentes na ordem dos degraus e MUST NOT haver dois degraus de transferência. Um degrau de transferência, quando existir, MUST ser o último. A configuração MUST ser opcional e removível: agente sem degraus não tem nenhum comportamento por inatividade. A configuração MUST NOT ser aceita para agente cujo modelo usa o motor do GPTMaker; `null` remove a configuração em qualquer motor.

#### Scenario: Definir mensagem e transferência
- **WHEN** o administrador configura 10 minutos → enviar "Ainda está por aí?" e 30 minutos → transferir, e salva
- **THEN** o agente passa a ter os dois degraus e a tela mostra a configuração salva

#### Scenario: Prazos fora de ordem ou repetidos
- **WHEN** o administrador tenta salvar dois degraus com o mesmo prazo, ou o segundo com prazo menor que o primeiro
- **THEN** o sistema recusa, indica o degrau com problema e não altera a configuração salva

#### Scenario: Transferência antes de outro degrau
- **WHEN** o administrador tenta salvar um degrau de transferência seguido de outro degrau
- **THEN** o sistema recusa e informa que a transferência deve ser o último degrau

#### Scenario: Mensagem vazia ou longa demais
- **WHEN** o administrador tenta salvar um degrau de mensagem sem texto, ou com mais de 1.000 caracteres
- **THEN** o sistema recusa e não altera a configuração salva

#### Scenario: Agente do GPTMaker
- **WHEN** alguém tenta configurar degraus num agente cujo modelo usa o motor do GPTMaker
- **THEN** o sistema recusa informando que a inatividade só vale para agentes de motor interno

#### Scenario: Agentes existentes
- **WHEN** a funcionalidade entra em produção
- **THEN** todo agente já existente continua sem degraus e se comporta como antes

### Requirement: Contagem do tempo de inatividade
O sistema MUST contar a inatividade a partir da última resposta entregue pelo agente ao cliente no diálogo. O prazo de cada degrau MUST ser medido a partir desse mesmo instante, e não do degrau anterior. Qualquer mensagem do cliente no diálogo MUST zerar a contagem e reabrir todos os degraus. Um degrau MUST disparar no máximo uma vez por contagem. Uma mensagem automática de inatividade MUST NOT reiniciar a contagem, de modo que os degraus seguintes continuem medidos a partir da última resposta do agente. Diálogo em que o agente ainda não respondeu MUST NOT ter contagem.

#### Scenario: Degraus medidos a partir da resposta
- **WHEN** o agente responde às 10:00 e há degraus de 10 e 30 minutos
- **THEN** o primeiro degrau dispara por volta das 10:10 e o segundo por volta das 10:30, sem nova mensagem do cliente

#### Scenario: Cliente volta a escrever
- **WHEN** o primeiro degrau já disparou e o cliente escreve às 10:15
- **THEN** a contagem é zerada e, depois da próxima resposta do agente, os dois degraus valem de novo

#### Scenario: Disparo único
- **WHEN** o prazo de um degrau venceu e ele já foi executado
- **THEN** o sistema não o executa outra vez, mesmo que o diálogo continue sem resposta

#### Scenario: Mensagem automática não reinicia a contagem
- **WHEN** o degrau de 10 minutos envia a mensagem às 10:10 e o degrau de 30 minutos está configurado
- **THEN** o degrau de 30 minutos dispara às 10:30, contado desde a resposta das 10:00

#### Scenario: Agente ainda não respondeu
- **WHEN** o cliente escreve e o agente não chegou a responder
- **THEN** nenhum degrau de inatividade dispara para esse diálogo

### Requirement: Quando a inatividade não dispara
O sistema MUST NOT executar um degrau quando o diálogo está em atendimento humano, quando o agente está inativo, quando o portal não está ativo ou quando a última resposta do agente tem mais de 24 horas. Quando o agente tem horário de funcionamento e o momento do disparo está fora dele, o sistema MUST adiar o degrau até o horário voltar, sem perdê-lo, desde que o limite de 24 horas desde a última resposta ainda não tenha passado. Quando mais de um degrau venceu enquanto estava adiado, o sistema MUST executar apenas o de maior prazo vencido e MUST considerar os anteriores como cumpridos. O chat de teste MUST NOT sofrer inatividade.

#### Scenario: Atendimento humano
- **WHEN** um operador está atendendo o diálogo e o prazo de um degrau vence
- **THEN** nada é enviado nem transferido

#### Scenario: Fora do horário
- **WHEN** o agente atende seg–sex 09:00–18:00, responde na sexta às 17:50 e há um degrau de 30 minutos
- **THEN** o degrau não dispara às 18:20 e é executado quando o horário voltar, desde que não tenham passado 24 horas desde as 17:50; se passaram, ele é descartado

#### Scenario: Vários degraus vencidos no adiamento
- **WHEN** dois degraus venceram enquanto o agente estava fora do horário e o horário volta dentro das 24 horas
- **THEN** apenas o degrau de maior prazo é executado e o outro não é enviado depois

#### Scenario: Diálogo antigo
- **WHEN** a última resposta do agente é de dois dias atrás
- **THEN** nenhum degrau é executado

#### Scenario: Agente inativo
- **WHEN** o agente foi desativado depois da última resposta e o prazo de um degrau vence
- **THEN** nada é enviado nem transferido

### Requirement: Ação de enviar mensagem
Ao executar um degrau de mensagem, o sistema MUST enviar o texto configurado no diálogo, como o bot do agente. O envio MUST NOT chamar o modelo, MUST NOT gerar débito de créditos e MUST NOT contar no limite diário de respostas do motor. A mensagem MUST ser gravada no histórico da conversa como fala do assistente, para que o agente saiba o que já foi dito quando o cliente voltar. Falha transitória no envio MUST fazer o degrau ser retentado sem duplicar a mensagem; recusa definitiva MUST ser registrada e o degrau dado por cumprido.

#### Scenario: Mensagem enviada sem custo
- **WHEN** o degrau de 10 minutos dispara com o texto "Ainda está por aí?"
- **THEN** o cliente recebe esse texto no diálogo, nenhum crédito é debitado e nenhuma chamada ao modelo é feita

#### Scenario: Histórico do agente
- **WHEN** a mensagem de inatividade foi enviada e o cliente responde "sim, estou aqui"
- **THEN** o agente responde sabendo que a última fala dele foi "Ainda está por aí?"

#### Scenario: Falha transitória
- **WHEN** o Bitrix24 falha temporariamente no envio da mensagem
- **THEN** o degrau é tentado de novo na próxima varredura e o cliente recebe a mensagem uma só vez

#### Scenario: Agente sem bot
- **WHEN** o degrau de mensagem vence e o agente não tem bot registrado no portal
- **THEN** nada é enviado, o fato é registrado e o degrau é dado por cumprido

### Requirement: Ação de transferir
Ao executar um degrau de transferência, o sistema MUST transferir o diálogo para o operador livre da Linha Aberta e passar o diálogo a atendimento humano, do mesmo modo que a transferência pedida pelo agente. Depois da transferência, nenhum degrau seguinte MUST disparar e o agente MUST NOT responder naquele diálogo enquanto o atendimento humano durar. A transferência MUST NOT enviar texto ao cliente além do que o degrau anterior de mensagem já enviou. Uma recusa definitiva do Bitrix24 (por exemplo, diálogo já com operador) MUST ser registrada sem repetir a tentativa.

#### Scenario: Transferir depois do silêncio
- **WHEN** o degrau de 30 minutos é de transferência e o prazo vence
- **THEN** o diálogo passa para o operador livre e a IA deixa de responder nele

#### Scenario: Falha transitória na transferência
- **WHEN** o Bitrix24 falha temporariamente ao transferir
- **THEN** o diálogo não fica marcado como atendimento humano e a transferência é tentada de novo na próxima varredura

#### Scenario: Sem operador disponível
- **WHEN** a transferência é recusada de forma definitiva pelo Bitrix24
- **THEN** o sistema registra a recusa, dá o degrau por cumprido e não tenta outra vez

### Requirement: Configurar e acompanhar na tela do agente
A tela do agente de motor interno MUST permitir adicionar, editar e remover os degraus, mostrando erros de validação junto ao degrau. A tela MUST NOT oferecer a configuração quando o modelo escolhido usa o motor do GPTMaker, e MUST NOT enviar os degraus nesse caso. O sistema MUST permitir apenas a quem pode gerenciar o agente alterar a configuração e MUST isolar a configuração e o estado de inatividade por portal.

#### Scenario: Remover todos os degraus
- **WHEN** o administrador remove todos os degraus e salva
- **THEN** o agente deixa de agir por inatividade, inclusive nos diálogos que já tinham contagem em andamento

#### Scenario: Agente de outro portal
- **WHEN** alguém tenta ler ou alterar a configuração de inatividade de um agente de outro portal
- **THEN** o sistema responde como agente inexistente
