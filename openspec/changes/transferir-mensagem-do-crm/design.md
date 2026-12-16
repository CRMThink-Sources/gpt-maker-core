# Design

## Decisions

- A checagem do texto vem antes do descarte de mensagens de sistema (`bot-events.service.ts`), porque
  não sabemos como o Bitrix24 marca essa mensagem.
- A decisão fica no `InboundGate`, depois do atendimento humano (não puxa de volta à fila uma conversa
  já com operador) e antes do horário e do saldo.
- `message_log` usa `SKIPPED_HUMAN`: sem migration.
- Falha transitória desfaz a marca de atendimento humano para a retentativa transferir.
