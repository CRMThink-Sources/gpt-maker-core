# Proposal

## Why

O cliente já cadastra servidores MCP no agente (`agent-mcp-connections`), mas quem conecta e invoca é o GPTMaker, então a conexão só vale para agente com espelho lá. O agente de motor interno (`gptmakerAgentId = null`) recusa o cadastro (`requireGptmakerId`) e o `EngineToolboxService` só oferece ao modelo as intenções e as três ferramentas de CRM. Sem MCP, o agente interno não alcança os sistemas do cliente (agenda, ERP, suporte) além do que as intenções de API cobrem, e o cliente precisa trocar de motor para isso.

## What Changes

- O ThinkFlow passa a ser **cliente MCP** do agente interno (SDK `@modelcontextprotocol/sdk`, transportes SSE e Streamable HTTP): conecta no servidor do cliente, lista as ferramentas e as executa durante a conversa, sem passar pelo GPTMaker.
- O cadastro no portal é o mesmo cartão de conexões e a mesma tabela `agent_mcp_connection`. Para agente interno a conexão é **local** (`gptmakerMcpId` nulo): criar, editar, remover, listar ferramentas, ativar/desativar e sincronizar têm um ramo local, como `IntentionService` já tem para agente sem `gptmakerAgentId`. O agente com espelho no GPTMaker segue como está.
- O motor oferece ao modelo as ferramentas MCP **ativas** do agente, nomeadas `mcp_<conexão>_<ferramenta>`, com o esquema de entrada do próprio servidor. A execução resolve a conexão pelo tenant e pelo agente da conversa, nunca por id vindo do modelo, com timeout, texto neutro em caso de falha, registro em `engine_tool_call` (origem `mcp`) e rastro da resposta.
- **O chat de teste chama o MCP de verdade** (decisão do produto), diferente das intenções de API, que são simuladas. O portal avisa isso na tela do teste.
- **OAuth no motor interno**: o ThinkFlow conduz o fluxo inteiro (descoberta dos metadados, registro dinâmico de cliente, PKCE, redirecionamento de volta para a nossa API, troca do `code`, tokens cifrados e renovação), sem o "colar o código" do GPTMaker. O usuário clica em "Autorizar", aprova na janela do provedor e a conexão fica `connected`.
- Segurança: URL do cliente bloqueada para destinos internos, com conferência do IP **resolvido** e conexão no mesmo IP (reaproveitando o `guardedLookup` de `ApiIntentionCaller`); cabeçalhos e tokens cifrados com `FieldCipher`, nunca em log nem no modelo; resultado truncado; ferramentas novas ficam inativas até o usuário ativar.
- Nova migration: coluna `tools_snapshot` na conexão, estados `PENDING_AUTH` e `REAUTH_REQUIRED` e a tabela `agent_mcp_oauth` (tokens cifrados, cliente registrado, `state` em hash e verificador PKCE da autorização em curso), apagada em cascata com a conexão.
- Rotas novas: `POST /app/agents/:agentId/mcp-connections/:id/oauth/authorize` (iniciar ou reiniciar a autorização, `@AppAuth('manage')`) e o callback público `GET /oauth/mcp/callback`, **fora** do prefixo `/mcp` do servidor MCP do CRM (que tem CORS aberto).

## Capabilities

### New Capabilities
- `engine-mcp-connections`: conexões MCP do agente de motor interno (cadastro local, ferramentas ativas, execução pelo motor, teste real, segurança de saída e isolamento por tenant).
- `engine-mcp-oauth`: autorização OAuth conduzida pelo ThinkFlow para essas conexões (início, callback, tokens, renovação, reautorização e revogação).

### Modified Capabilities
- `agent-engine-tools`: o requisito "Ferramentas oferecidas ao modelo" passa a incluir as ferramentas MCP ativas, e "Falha de ferramenta e isolamento" passa a cobrir a origem MCP.
- `engine-tool-call-log`: o registro de cada execução passa a aceitar a origem `mcp`.

## Impact

- Backend: `agent-mcp` (service com ramo local, controller com a rota de callback do OAuth, repository), novo cliente MCP e provedor de OAuth, `engine-tools` (`EngineToolboxService`, definições e nomes das ferramentas, métricas), `intentions` (extrair o `guardedLookup` para `shared/http`), `shared/database/schema/agent-mcp.ts` + migration, job de limpeza de autorizações expiradas no worker (a renovação do token é sob demanda).
- `packages/contracts`: `McpConnectionView` com `status: 'pending_auth'` e `authorizationUrl`, entrada de criação com `authType: 'OAUTH'` para o motor interno, origem `mcp` nos tipos de chamada de ferramenta.
- Frontend: `mcp-connections-card.tsx` e `lib/mcp-connections.ts` (estado "Aguardando autorização", botão "Autorizar" com janela, aviso no chat de teste), mensagens nos três idiomas (`agentForm.json`).
- Config: o `redirect_uri` do OAuth é `${API_PUBLIC_URL}/oauth/mcp/callback` (variável já existente); a origem do portal para o `postMessage` é a do abridor, gravada ao iniciar a autorização e conferida contra `frontendOrigins`.
- Relação com as changes abertas: **esta change é independente de `agent-mcp-oauth`**, que depende do GPTMaker e continua pendente para o agente com espelho. A recusa de agente interno existe só no código (`requireGptmakerId`), não em spec. O schema de contracts deixa de rejeitar `OAUTH` por conta própria: a recusa passa para o service, que aceita `OAUTH` só no ramo local e continua recusando no agente com espelho (cenário "Autenticação OAuth" de `agent-mcp-connections`, que segue valendo para ele) até `agent-mcp-oauth` ser implementada. Ordem de arquivamento: `agent-mcp-connections` → esta; `agent-mcp-oauth` depois, quando destravar. Esta change reaproveita a tabela, o cartão e as validações de URL e cabeçalho de `agent-mcp-connections`, então precisa que ela esteja implementada e arquivada antes.
- Dependências: nenhuma nova. O SDK já está em `backend/package.json`; a `fetch` protegida usa só `node:http(s)` (spike 1.1: `undici` não é necessário). A validação dos argumentos usa `z.fromJSONSchema` do zod 4, já no projeto.
