# Proposal

## Why

Em staging, a maioria das respostas do agente de motor interno sai sem nenhum trecho da base de conhecimento. Parte disso é esperado, mas o desenho atual amplifica: a consulta é **só o texto da última mensagem do cliente**, então respostas curtas de qualificação ("Londrina", "próprio", "daqui 3 meses") e perguntas de continuação ("e o prazo?") quase nunca chegam perto de um trecho (distância de cosseno máxima 0,6). Além disso, "nenhum trecho" é ambíguo no rastro: não dá para saber se a base não cobre o assunto, se o limite ficou apertado, se nada foi indexado ou se a busca falhou. E a janela "Ver o que o atendente usou" é estreita e cheia de texto, difícil de ler.

## What Changes

- A consulta de conhecimento passa a levar contexto: quando a mensagem do cliente é curta, é acrescida da última pergunta do agente na sessão, para a busca entender a que a resposta se refere. Mensagens longas seguem como estão.
- A busca informa por que veio vazia: **menor distância encontrada** (para ver se ficou logo acima do limite), **sem treinamento indexado**, **falha** ou **sem texto** (imagem sem legenda). Esse motivo é gravado no rastro da resposta.
- A janela do rastro é redesenhada: mais larga, com resumo no topo (contagem de treinamentos e ações e o motivo da busca vazia), seções claras e blocos longos rolando e copiáveis. O prompt enviado continua só no backoffice.
- Muda o schema: coluna nova, nula, em `engine_response_trace` com o resultado da busca (sem conteúdo de cliente), com migration nova.

## Capabilities

### New Capabilities

Nenhuma.

### Modified Capabilities

- `internal-engine`: a consulta de conhecimento ganha contexto quando a mensagem é curta; o resultado da busca (inclusive o motivo de vazio) é gravado no rastro da resposta.
- `agent-admin-view`: a janela do rastro mostra o resumo e o motivo da busca vazia, no layout novo; a regra de o prompt aparecer só no backoffice continua.

As specs `agent-response-trace` e `agent-chats` ainda estão na change não arquivada `rastro-da-resposta-do-agente`; por isso os deltas ficam nas duas specs vivas acima.

## Impact

- Backend: `knowledge/knowledge.service.ts`, `knowledge.repository.ts`, `knowledge.types.ts` (consulta com contexto e resultado da busca), `engine/internal.engine.ts` e `conversation-history` (última pergunta do agente), `engine/response-trace.ts` e `response-trace.repository.ts` (gravar o resultado), `chats/chat-views.ts` e `chats.service.ts` (expor).
- Schema e migration: coluna nova em `engine_response_trace`, revisão do `guardiao-migracoes`.
- Contracts: `ResponseTraceView` ganha o resultado da busca (rebuild obrigatório).
- Frontend: `components/response-trace-modal.tsx` (compartilhado por `/app` e `/admin`), textos nos três idiomas, testes.
- Custo: o embedding da consulta com contexto é de poucos tokens a mais por resposta curta; a medição em `engine_usage` continua igual.
- Fora do escopo: reescrever a pergunta com um modelo (query rewriting), mudar `KNOWLEDGE_MAX_DISTANCE` ou `KNOWLEDGE_TOP_K` (continuam ajustáveis por ambiente), busca híbrida e respostas anteriores ao recurso.
