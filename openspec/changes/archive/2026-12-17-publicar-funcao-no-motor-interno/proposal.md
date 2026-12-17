# Proposal

## Why

Criar um agente a partir de uma função (SDR, Suporte, Agendamento etc.) com modelo do motor interno termina sempre em `FAILED` com `AGENT_WITHOUT_GPTMAKER`. O `FunctionPublisher` exige o espelho no GPTMaker (`requireGptmakerId`) antes de qualquer etapa, e o agente interno não tem `gptmakerAgentId`. O comportamento e o perfil já vão na criação, mas os treinamentos e as intenções da função nunca chegam ao agente, e a tela mostra "A última publicação não terminou". Os serviços de treinamento, intenção e acesso ao CRM já têm ramo local para agente interno; só a publicação ficou para trás.

## What Changes

- O publicador de função passa a aceitar agente de motor interno: treinamentos, intenções e acesso ao CRM da função são aplicados pelos caminhos locais que já existem, sem chamar o GPTMaker.
- Etapas exclusivas do GPTMaker ficam de fora no agente interno, com aviso claro em vez de falha: regras de transferência para outros agentes e treinamentos de site e vídeo do modo avançado.
- A publicação de um agente interno conclui em `IDLE` (e não `FAILED`) quando só o que é exclusivo do GPTMaker foi ignorado; o que foi ignorado aparece na prévia e no resultado da publicação.
- A remoção e a comparação com o estado publicado (idempotência, "nada mudou") passam a funcionar com itens locais.
- O teste de integração que fixa a falha (`agent-function-publication.test.ts`, "agente de motor interno: a publicação falha com AGENT_WITHOUT_GPTMAKER") é trocado por testes do novo comportamento.
- Sem mudança de schema nem de migrations previstas.

## Capabilities

### New Capabilities

Nenhuma.

### Modified Capabilities

- `internal-engine`: novo requisito para a publicação de função em agente de motor interno (o que é aplicado localmente, o que é ignorado e como isso é informado) e ajuste do requisito "Transparência do que o motor interno não cobre" para listar transferência entre agentes e mídia do modo avançado. O requisito de publicação de função vive na change ainda não arquivada `agent-function-templates` (`agent-function-configuration`), que não é uma spec viva, por isso o delta fica em `internal-engine`.

## Impact

- Backend: `modules/agent-functions/function-publisher.ts` (barreira da linha 87, `applyTransfers`, mídia do modo avançado, estado publicado), `agent-function.service.ts` (prévia e resultado com os itens ignorados), `function-transfer-targets.ts` (destino sem espelho).
- Possível ajuste em `TrainingService`/`IntentionService`/`CrmAccessService` se o fluxo de publicação (chaves gerenciadas, remoção por `agent_function_resource`) depender de ids do GPTMaker.
- Contracts: tipo do resultado/prévia da publicação, se ganhar a lista de itens ignorados (`@gptmaker/contracts`, exige rebuild).
- Frontend: aviso na prévia e no estado da publicação do agente interno.
- Testes: `backend/test/integration/agent-function-publication.test.ts` e unitários do publicador.
- Fora do escopo: transferência entre agentes no motor interno, treinamentos de site e vídeo, troca de motor de agente já publicado.
