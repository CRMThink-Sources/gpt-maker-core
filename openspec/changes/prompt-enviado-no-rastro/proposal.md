# Proposal

## Why

Para entender uma resposta ruim do agente de motor interno, hoje é preciso entrar por SSH no Droplet, decifrar o texto com a chave do contêiner e remontar o prompt por script. O rastro de cada resposta já mostra os trechos de conhecimento e as ferramentas executadas, mas **o prompt de sistema enviado ao OpenRouter não é gravado em lugar nenhum**. Remontá-lo depois não prova o que o modelo viu: o comportamento da função pode ter sido republicado, a data muda e os trechos dependem da pergunta. O suporte precisa ver, no backoffice, exatamente o que foi enviado em cada resposta.

## What Changes

- O motor interno passa a gravar, no rastro de cada resposta de conversa real (`engine_response_trace`), o **prompt de sistema efetivamente enviado**, o modelo, o limite de tokens de saída, a quantidade de mensagens de histórico enviadas e os nomes das ferramentas oferecidas. O conteúdo fica cifrado, truncado e com a mesma retenção do histórico (apagado em cascata com a mensagem).
- O backoffice mostra esse registro na aba de conversas, num bloco recolhido "Prompt enviado" por resposta. A leitura continua auditada por `agent.chats.view` antes de responder (503 se a auditoria não gravar), e a auditoria continua guardando só ids.
- **O portal do cliente não recebe o prompt**: a rota do portal (`AppAuth('manage')`) segue devolvendo o rastro como hoje, sem o campo.
- Respostas anteriores à mudança não têm o prompt; a tela explica isso em vez de mostrar vazio.
- Falha ao gravar o prompt não afeta a resposta (mesma regra do rastro).
- Muda o schema: uma coluna nova, nula, em `engine_response_trace`, com migration nova.

## Capabilities

### New Capabilities

Nenhuma.

### Modified Capabilities

- `internal-engine`: novo requisito de gravar, junto do rastro, o prompt enviado ao modelo, com cifra, limite de tamanho e retenção iguais às do rastro.
- `agent-admin-view`: novo requisito de mostrar o prompt enviado de cada resposta somente no backoffice, sob a auditoria de leitura de conversas.

As specs `agent-response-trace` e `agent-chats` ainda estão na change não arquivada `rastro-da-resposta-do-agente` e por isso não são alvo de delta; quando ela for arquivada, o requisito de gravação pode migrar para `agent-response-trace`.

## Impact

- Backend: `engine/internal.engine.ts` (captura do que é enviado), `engine/response-trace.ts` e `response-trace.repository.ts` (blob e coluna novos), `chats/chats.service.ts` e `chat-views.ts` (campo só para o backoffice), `backoffice/agent-admin.controller.ts` e `agent-admin.service.ts` (pedem o prompt).
- Schema e migration: coluna nova em `engine_response_trace` (`backend/src/shared/database/schema/engine.ts`, `backend/drizzle/`), revisão do `guardiao-migracoes`.
- Contracts: tipo do prompt enviado e do rastro do backoffice em `packages/contracts/src/agent-chats.ts` (rebuild obrigatório).
- Frontend: bloco recolhido em `frontend/src/app/admin/tenants/[id]/agents/[agentId]/chats-tab.tsx`, com testes e textos i18n.
- Armazenamento: cerca de 3 a 4 KB por resposta, cifrado, com a retenção do histórico.
- Fora do escopo: mostrar o prompt no portal; guardar a parte fixa uma vez por versão do comportamento (registrado como otimização futura); respostas anteriores; o teste do agente (que não grava rastro).
