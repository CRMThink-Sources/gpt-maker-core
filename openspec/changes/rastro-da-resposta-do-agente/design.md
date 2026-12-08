# Design

## Context

Motivação e escopo: ver `proposal.md`. Estado atual relevante:

- `InternalEngine.reply` monta o prompt com `found.snippets` (a busca devolve só `string[]`), roda `converse` (ciclos de ferramenta) e grava o histórico com `history.append`, que hoje não devolve os ids inseridos. `ToolRunResult` devolve só `{content, reusable}`.
- `engine_tool_call` (spec `engine-tool-call-log`) é gravado fora do caminho da resposta, só com metadados. Fica como está: o rastro novo é outra tabela, com outra política de conteúdo.
- `conversation_message.content` é `encryptedText` e a rotina `conversation-retention` apaga por `created_at` com um `delete ... where id in (select ...)`.
- `AppAuth('manage')` existe para rotas do portal; o backoffice grava `agent.view` antes de responder e devolve 503 se falhar (`AgentAdminService.view`).
- O contexto do canal é `tenantId:dialogId` (`dialogKey` do histórico); o chat de teste usa contexto próprio.

## Goals / Non-Goals

**Goals:**
- Dar ao cliente (portal) e ao operador (backoffice) a mesma janela por resposta, com treinamentos usados e ações com retorno.
- Gravar sem custo perceptível na resposta e sem nova rotina de retenção.

**Non-Goals:**
- Espelhar conversas de agentes do GPTMaker.
- Busca textual dentro das conversas, exportação, reenvio ou qualquer escrita.
- Rastro das respostas do chat de teste e dos avisos fixos do sistema (limite diário), que não são resposta do modelo.
- Alterar `engine_tool_call`, o débito de créditos ou a seleção de trechos.

## Decisions

### D1. Uma linha de rastro por mensagem do assistente, com FK em cascata
Tabela `engine_response_trace`: `id`, `tenant_id`, `agent_id`, `dialog_key`, `assistant_message_id` (FK única para `conversation_message.id`, `ON DELETE CASCADE`), `message_id` (a chave do evento, a mesma de `engine_usage`), `knowledge` e `tools` (ambos `encryptedText` com JSON) e `created_at`. Índice por `(tenant_id, agent_id, dialog_key)`.

A cascata faz a retenção sozinha: a rotina existente apaga a mensagem e o rastro sai junto, sem job novo e sem janela em que o rastro sobrevive ao texto. Alternativa descartada: colunas novas em `conversation_message` (misturaria rastro com mensagem do usuário e do papel `TOOL`, e a coluna `tool_calls` existente foi pensada para outro uso). Outra descartada: rastro com retenção própria (dois prazos para explicar e um rastro órfão sem a mensagem).

Uma linha por resposta, e não por ferramenta, porque o modal sempre lê a resposta inteira; o JSON cifrado evita muitas linhas e muitas cifras.

### D2. Coleta dentro do motor, gravação depois do histórico e sem esperar
- `KnowledgeResult` ganha `sources?: Array<{ trainingId; distance; content }>`, na mesma ordem de `snippets`. A seleção não muda.
- `ToolRunResult` ganha `trace?: { kind, name, outcome, durationMs, args, output, detail? }`. O `EngineToolboxService` preenche com o que já tem em `Done` e `call.function.arguments`; para o Bitrix, `detail` leva o `results` da execução (tipo, `ok`, ids, erro); para a API do cliente, `output` é o corpo já formatado.
- `converse` acumula os `trace` na ordem de execução. Depois de `history.append` (que passa a devolver os ids), o motor grava o rastro com o id da mensagem do assistente, como `Promise.resolve().then(...).catch(log)`, o mesmo padrão de `persist` do toolbox: nada de `await` no caminho da resposta, falha só vira log.
- Só `input.source === 'channel'` grava. Avisos de limite diário (`billable: false`) não passam por esse caminho.

Alternativa descartada: gravar na mesma transação do histórico (uma falha do rastro derrubaria a conversa, o que a spec proíbe). Alternativa descartada: reconstruir o rastro depois a partir de `intention_execution` e `training_chunk` (o chunk pode ter sido reindexado e o retorno não está lá).

### D3. Limites e o que nunca entra
Limites fixos: argumentos 2000 caracteres (JSON serializado), cada retorno e `detail` 2000, cada trecho 1000. Cada item leva `truncated: boolean`. O orçamento total de um rastro fica em torno de uns 25 KB no pior caso (até 4 trechos pelo `KNOWLEDGE_TOP_K` e as chamadas dos ciclos de ferramenta), o que a cifra e o `text` do Postgres suportam bem.
Não entram: cabeçalhos de autenticação, token da intenção, URL da API do cliente (o toolbox nunca os passa para `trace`; só `fields` e o corpo devolvido). O retorno da API pode, em teoria, repetir um segredo que a própria API ecoe; é limite aceito e documentado no runbook.

### D4. Módulo `chats` para ler, no portal e no backoffice
Novo módulo `backend/src/modules/chats` com `ChatsService` (lista de diálogos, mensagens, rastro) e o controller do portal. O backoffice importa o serviço pelo `index.ts` e acrescenta a auditoria no `AgentAdminController`/`AgentAdminService`. O `ResponseTraceRepository` e o `ConversationHistoryRepository` ficam no `engine` (quem grava) e são exportados no `index.ts` do `engine`; `chats` não escreve. Nomes de treinamento vêm do módulo de treinamento pelo `index.ts`. Sem ciclo: `engine` não importa `chats`.

O serviço sempre recebe `tenantId` e `agentId`, confere que o agente é do tenant e de motor interno (`gptmakerAgentId` nulo; agente de outro tenant responde 404) e só então lê. O `dialogId` da rota vira `dialogKey` como `${tenantId}:${dialogId}`: o tenant vem da sessão ou da rota do backoffice, nunca do identificador enviado, então um `dialogId` de outro tenant simplesmente não existe.

### D5. Rotas
Portal (`AppAuth('manage')`, DTOs de `@gptmaker/contracts`):
- `GET /agents/:agentId/chats?cursor&limit`: diálogos (`dialogId`, `contactName`, `lastMessageAt`, `messageCount`), mais recentes primeiro, só `USER`/`ASSISTANT`, só chaves com o prefixo do tenant (o teste fica de fora). O nome vem de `dialog_state` por `(tenant_id, dialog_id)`.
- `GET /agents/:agentId/chats/:dialogId/messages?cursor&limit`: mensagens em ordem cronológica; cada resposta do assistente traz `hasTrace`.
- `GET /agents/:agentId/chats/:dialogId/messages/:messageId/trace`: o rastro descriptografado, com o nome de cada treinamento resolvido na hora (apagado ⇒ `removed: true`, mantendo o trecho gravado).

Backoffice, sob `admin/tenants/:id/agents/:agentId/chats` com as mesmas três formas e o mesmo `ChatsService`. As três gravam `agent.chats.view` antes de responder (D6).

Paginação por cursor, como em `engine_tool_call`: a lista agrega por `dialog_key` e ordena por `(max(created_at), dialog_key)`; as mensagens usam o cursor `(created_at, id)` com o texto do banco em microssegundos.

### D6. Auditoria `agent.chats.view` em toda requisição que entrega conteúdo
Cada leitura da lista, das mensagens e do rastro no backoffice grava `agent.chats.view` (operador, tenant, agente e, conforme o caso, `dialogId` e o id da mensagem), sem copiar nome nem texto, antes de responder; se a gravação falhar, a resposta é 503 e nada é entregue, igual a `agent.view`. Não se audita só "a abertura" porque a lista (com o nome do contato), a paginação e o rastro também entregam conteúdo; uma linha de auditoria por requisição é barata e dispensa decidir o que conta como "abrir". O rótulo legível entra na tela de Auditoria.

### D9. Nome do contato em `dialog_state`
Coluna nova `contact_name` (`encryptedText`, anulável) em `dialog_state`, que já tem uma linha por `(tenant_id, dialog_id)`. O motor grava `EngineInput.chatName` (vindo de `message.user.name` do Bitrix) em cada resposta do canal, sem `await` e sem derrubar a resposta (mesmo padrão do rastro, D2); só `source === 'channel'` grava, porque o `chatName` do teste é "Teste — usuário". Um `upsert` por resposta (`on conflict (tenant_id, dialog_id) do update set contact_name`, sem tocar nas demais colunas) mantém o nome mais recente; só roda quando o `chatName` veio preenchido, para um nome ausente nunca apagar o já conhecido.

Retenção: `dialog_state` não é apagado pela rotina do histórico, então o nome sobreviveria às mensagens. A rotina `conversation-retention`, depois de cada lote, anula `contact_name` dos diálogos que ficaram sem nenhuma mensagem em `conversation_message`. O resto do `dialog_state` (humano ativo, sessão, chat do GPTMaker) continua intocado.

Alternativa descartada: guardar o nome em cada linha de `conversation_message` (repete o dado em toda mensagem). Outra descartada: coluna em `engine_response_trace` (só existe para respostas do assistente e perderia o nome de diálogos sem resposta ainda).

### D7. Frontend
Um componente compartilhado em `frontend/src/components/` (`response-trace-modal`) e a lógica pura de montagem em `lib/`, usado pelas duas telas. No portal: `/app/agents/[id]/chats` (lista) e `/app/agents/[id]/chats/[dialogId]` (mensagens com o botão de rastro em cada resposta do agente). No backoffice: nova aba na ficha do agente com o mesmo fluxo, sem controles de edição. Antes de escrever código de Next, consultar `node_modules/next/dist/docs/` (regra do `frontend/AGENTS.md`). Clientes de API em `lib/`, tipos de `@gptmaker/contracts`, textos em português nos arquivos de i18n existentes do portal.

### D8. Documentação
`CLAUDE.md`: a frase "o texto das conversas nunca é exposto" passa a "só a aba de conversas, auditada por `agent.chats.view`, expõe texto"; adicionar o módulo `chats` e a tabela. `docs/runbook.md`: retenção do rastro (segue `ENGINE_HISTORY_RETENTION_DAYS`) e o limite de segredo ecoado.

## Risks / Trade-offs

- [Dado do cliente final passa a ficar em repouso (argumentos e retornos)] → cifrado com `FieldCipher`, truncado, filtrado por tenant, mesma retenção do histórico, nunca em log; o backoffice só lê auditado.
- [Exceção à regra "backoffice não expõe conversa"] → limitada a uma aba, com auditoria obrigatória e falha fechada (503); documentada em spec e no `CLAUDE.md`.
- [Rastro perdido se o processo cair entre responder e gravar] → aceito: o rastro é diagnóstico, não contábil. A ausência aparece na janela como "anterior ao recurso ou já apagado".
- [Agregação da lista por `dialog_key` em agentes com muitas mensagens] → o índice `(tenant_id, agent_id, dialog_key, created_at)` já existe e a retenção de 90 dias limita o volume; se pesar, uma tabela de resumo por diálogo entra depois sem mudar a API.
- [Trecho gravado difere do treinamento atual (editado ou reindexado)] → a janela mostra o trecho gravado, que é o que o modelo recebeu; o nome do treinamento é resolvido na leitura e vira "removido" se apagado.
- [Cascata apaga rastro junto com a mensagem mesmo que ainda seja útil] → coerente com a retenção atual; prazo único e simples.
- [Nome do contato é dado pessoal que sobrevive em `dialog_state`] → cifrado, anulado pela retenção quando o diálogo fica sem mensagens, nunca em log e sempre filtrado por tenant; a lista do backoffice que o entrega é auditada.
- [Diálogos antigos ficam sem nome até a próxima mensagem] → aceito: sem backfill; a lista mostra só o identificador até o contato escrever de novo.

## Migration Plan

1. Migration aditiva com `db:generate` (tabela, índices e a coluna anulável `contact_name` em `dialog_state`); nenhuma outra alteração em tabela existente e nenhum backfill.
2. Deploy no staging pelo `develop`; conferir com uma conversa real que o rastro aparece e que a ausência nas respostas antigas é explicada.
3. Rollback: reverter o deploy; a tabela nova pode ficar sem uso (nada depende dela) ou ser removida por migration posterior.
