# Proposal

## Why

Para avaliar o custo de uma resposta do agente de motor interno (quantos tokens de entrada e saída, quanto custou, em que modelo), hoje é preciso entrar por SSH no servidor e consultar o banco. Foi o que se fez para descobrir o peso fixo de ~4,4 mil tokens por turno e as respostas com duas rodadas de ferramenta (7,5 mil a 11 mil tokens). O suporte precisa ver esse consumo no backoffice, ao lado do rastro, sem acesso ao servidor. O portal do cliente **não** deve ver esses números: o cliente paga créditos fixos por resposta, e tokens e custo expõem a margem.

## What Changes

- A janela "Ver o que o atendente usou" do **backoffice** ganha uma seção "Consumo" com os tokens de entrada, de saída e de embedding da busca, o custo estimado em USD, o custo reportado pelo OpenRouter (quando houver) e o modelo.
- A leitura é a mesma já auditada (`agent.chats.view`, 503 se a auditoria falhar) e filtrada por tenant e agente. A auditoria continua guardando só ids.
- O portal do cliente continua sem receber o consumo: a rota e o tipo do portal não mudam.
- Resposta sem registro de uso (anterior ao recurso, de teste ou ainda não gravado pelo worker) mostra uma explicação, não um vazio.
- Sem migration: os dados já existem em `engine_usage`.

## Capabilities

### New Capabilities

Nenhuma.

### Modified Capabilities

- `internal-engine`: o consumo medido de cada resposta passa a poder ser lido junto do rastro, somente pelo backoffice.
- `agent-admin-view`: a janela do rastro mostra o consumo da resposta, só no backoffice.

As specs `agent-response-trace` e `agent-chats` continuam na change não arquivada `rastro-da-resposta-do-agente`, por isso os deltas ficam nas duas specs vivas acima.

## Impact

- Backend: `chats/chats.repository.ts` (leitura do uso por mensagem), `chats/chats.service.ts` e `chat-views.ts` (`adminTrace` com o consumo), `engine/response-trace.repository.ts` (devolver o `message_id` do rastro).
- Contracts: `ResponseUsageView` e o campo `usage` em `AdminResponseTraceView` (rebuild obrigatório); `ResponseTraceView` do portal não muda.
- Frontend: seção "Consumo" em `components/response-trace-modal.tsx`, ligada só com `showPrompt` (ou prop explícita equivalente), textos em pt-BR, en e es, testes.
- Sem schema, sem migration, sem custo de armazenamento.
- Fora do escopo: mostrar consumo no portal; margem em reais por resposta (a tela de uso agregado do backoffice já a calcula); número de rodadas de ferramenta (não é gravado hoje); gravar tokens lidos do cache.
