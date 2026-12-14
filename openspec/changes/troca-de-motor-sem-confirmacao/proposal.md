# Proposal

## Why

O quadro de confirmação ao trocar o modelo entre motores atrapalha a troca e o dono do produto pediu para removê-lo.

## What Changes

- A troca de modelo entre motores salva direto, sem aviso nem caixa de confirmação.
- A API deixa de exigir `confirmEngineSwitch` (o campo e o erro `ENGINE_SWITCH_NOT_CONFIRMED` saem).
- O efeito da troca não muda: a conversa recomeça sem o contexto anterior.

## Capabilities

### Modified Capabilities

- `internal-engine`: troca de modelo sem confirmação.

## Impact

Contratos, `agents` e formulário do agente no portal. Sem migration.
