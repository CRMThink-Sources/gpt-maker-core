# Proposal

## Why

Hoje o agente de motor interno só age quando o cliente escreve. Se o cliente some no meio da conversa, o diálogo fica aberto sem ninguém retomar: o agente não pergunta se o cliente ainda está lá e a conversa não chega a um atendente. O cliente precisa de uma forma de definir, por agente, o que acontece depois de N minutos de silêncio.

## What Changes

- Nova configuração por agente de motor interno: até 3 **degraus de inatividade**, cada um com `minutos` e uma `ação`: **enviar mensagem** (com texto) ou **transferir** a conversa para atendente.
- O relógio parte da **última resposta entregue pelo agente** (o cliente é quem deve responder). Qualquer mensagem do cliente zera o relógio e reabre todos os degraus.
- Um job do worker, a cada minuto, procura os diálogos cujo prazo de algum degrau venceu e executa a ação (precisão de cerca de 1 minuto).
- Não dispara quando: há atendimento humano ativo; o agente está fora do horário de funcionamento (o degrau é adiado até abrir); o diálogo está parado há mais de 24 h; o agente está inativo ou o portal não está ativo.
- A mensagem automática não chama o modelo, não gera débito de créditos e entra no histórico do motor como fala do assistente.
- A transferência reusa `HumanHandoff.start`; depois dela nenhum degrau seguinte dispara.
- Tela do agente (portal) para configurar os degraus; validações no contrato compartilhado.
- Migration: `agent.inactivity_rules` (jsonb) e, em `dialog_state`, o instante da última resposta do agente e o último degrau disparado.

Fora do escopo: agentes com espelho no GPTMaker (o GPTMaker tem sua própria lógica), encerrar o diálogo no Bitrix, ações além de mensagem e transferência, prazos em segundos, e texto por idioma (a mensagem é um texto único, como o aviso fora do horário).

## Capabilities

### New Capabilities
- `agent-inactivity`: configuração por agente de degraus de inatividade (minutos → enviar mensagem ou transferir), regras de contagem do relógio, condições em que não dispara e execução das ações.

### Modified Capabilities
<!-- Nenhuma: horário de funcionamento e motor interno só são consultados, os requisitos deles não mudam. -->

## Impact

- `packages/contracts`: schema zod `InactivityRules` (e campo em `AgentView`/atualização do agente).
- `backend/src/shared/database/schema/agents.ts` + migration nova em `backend/drizzle/`.
- `backend/src/modules/channel`: gravar o instante da última resposta do agente ao publicar a resposta; zerar degraus ao receber mensagem do cliente; `InactivityJob` e serviço no worker; ação de mensagem reusa `imbot.v2.Chat.Message.send`, transferência reusa `HumanHandoff.start`.
- `backend/src/modules/engine`: gravar a mensagem automática no histórico (`ConversationHistoryRepository.append`).
- `backend/src/modules/agents`: validação e persistência da configuração; só agente de motor interno (`gptmakerAgentId = null`).
- `frontend/src/app/app`: seção de inatividade na tela do agente.
- Sem dependências novas; sem mudança de filas ou de topologia do RabbitMQ.
