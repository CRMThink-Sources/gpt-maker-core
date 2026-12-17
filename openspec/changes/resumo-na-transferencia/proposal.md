# Proposal

## Why

Quando o agente de motor interno passa a conversa para uma pessoa, o Bitrix24 só troca o responsável. O atendente não sabe quem é o contato, o que ele quer nem o que já foi tentado, e o cliente precisa repetir tudo.

## What Changes

- Depois de cada transferência de um agente de motor interno, a equipe recebe uma nota com contato, pedido, o que já foi feito, o que falta e o motivo da transferência.
- O texto é escrito por um modelo fixo (Claude Haiku 5.5) a partir da sessão atual da conversa. Se o modelo falhar (ou o portal estiver sem créditos), a nota é montada sem IA, com os dados disponíveis.
- A nota nunca é visível ao cliente final.
- A transferência acontece antes; a nota não atrasa nem impede a transferência.
- A nota não gera débito de créditos; o custo da chamada ao modelo é registrado como uso do motor.
- Fora do escopo: agentes do GPTMaker, tela no portal para configurar a nota, texto personalizável.

## Capabilities

### New Capabilities

- `agent-handoff-note`: nota de resumo para a equipe quando o agente de motor interno transfere a conversa.

### Modified Capabilities

## Impact

- `backend/src/modules/channel/`: os três caminhos de transferência (`HumanHandoff`, sem créditos, falha de entrega) pedem a nota; consumidor novo no worker.
- `backend/src/modules/engine/`: geração do resumo.
- `backend/src/shared/messaging/topology.ts`: fila nova.
- `backend/src/config/env.ts`: chave para ligar/desligar.
- Bitrix24: publicação da nota (método a definir por teste no staging; pode exigir escopo novo do app).
- Sem migration e sem mudança no frontend.
