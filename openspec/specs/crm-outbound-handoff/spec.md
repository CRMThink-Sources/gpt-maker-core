# crm-outbound-handoff Specification

## Purpose
Entregar a um atendente, sem resposta do agente, a conversa que recebeu uma mensagem disparada pelo
CRM do Bitrix24.

## Requirements

### Requirement: Mensagem do CRM vai ao atendente
Mensagem que contenha `[Mensagem enviada a partir do CRM]`, `[Message sent from the CRM]` ou
`[Mensaje enviado desde el CRM]`, ainda que marcada como de sistema, MUST NOT ser enviada ao agente
nem gerar débito, e a conversa MUST ser transferida a um atendente, também fora do horário e sem
saldo. Mensagem de bot MUST NOT disparar a regra.

#### Scenario: Disparo pelo CRM
- **WHEN** chega à conversa uma mensagem com um dos textos
- **THEN** o agente não responde, nada é debitado e a conversa vai para um atendente

#### Scenario: Falha na transferência
- **WHEN** a transferência falha de forma transitória
- **THEN** a mensagem é tentada de novo e a transferência não é perdida
