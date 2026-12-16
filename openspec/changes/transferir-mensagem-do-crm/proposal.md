# Proposal

## Why

Mensagem disparada pelo CRM indica que alguém da equipe está tratando o contato. O agente não deve
responder a ela.

## What Changes

- Mensagem com `[Mensagem enviada a partir do CRM]`, `[Message sent from the CRM]` ou
  `[Mensaje enviado desde el CRM]` não vai ao agente, e a conversa é transferida a um atendente.
- Vale para os dois motores e para qualquer mensagem da conversa.

## Capabilities

### New Capabilities
- `crm-outbound-handoff`: transferir ao atendente a conversa com mensagem disparada pelo CRM.

### Modified Capabilities

## Impact

`backend/src/modules/channel`. Sem banco, sem tela, sem variável de ambiente.
