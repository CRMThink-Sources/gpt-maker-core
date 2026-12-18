# Proposal

## Why

O agente de motor interno consulta o texto do treinamento, mas a imagem anexada a ele não chega ao cliente, ao contrário do que acontece no GPTMaker. A tela de treinamentos avisava essa e outras limitações.

## What Changes

- A resposta do motor interno leva a imagem do texto de treinamento que ela usou.
- O aviso "Este agente usa o motor interno" sai da tela de treinamentos.
- A imagem sai da lista "O que o motor interno ainda não cobre".
- Site, vídeo e documento continuam fora do motor interno.

## Capabilities

### Modified Capabilities

- `agent-knowledge-base`: envio da imagem do trecho usado.
- `internal-engine`: transparência sem a imagem e sem o aviso na tela de treinamentos.

## Impact

`knowledge` (imagem junto do trecho), `engine` (marcador no prompt e anexo na resposta), `agent-test` (resposta que é só imagem), contratos e frontend. Sem migration.
