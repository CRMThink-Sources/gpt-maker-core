# MCP no GPTMaker

Levantamento da change `crm-semantic-layer-mcp` (tarefas 1.1 a 1.3). Fonte: OpenAPI em https://developer.gptmaker.ai/api-reference/mcp (lido em 2026-10-15). Nada aqui foi exercitado contra a API real ainda.

## Conexão por API

**Existe.** Todas as rotas usam o mesmo Bearer token do partner.

| Rota                                         | Uso                                     | Resposta 200                                                                    |
| -------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------- |
| `POST /v2/agent/{agentId}/mcp/add`           | Cria a conexão MCP no agente            | `{ connected, success, id, url }` (`url` só no fluxo OAuth)                     |
| `POST /v2/mcp/connect`                       | Conclui conexão OAuth (`code`, `state`) | `{ agentId, success, mcpId }`                                                   |
| `GET /v2/mcp/{mcpId}/tools`                  | Lista as ferramentas descobertas        | `[{ id, agentId, integrationId, active, name, description, inputSchema, ... }]` |
| `GET /v2/mcp/{mcpId}/tool/{toolId}/active`   | Ativa uma ferramenta                    | `{ success }`                                                                   |
| `GET /v2/mcp/{mcpId}/tool/{toolId}/inactive` | Desativa uma ferramenta                 | `{ success }`                                                                   |
| `GET /v2/mcp/{mcpId}/sync-tools`             | Relê as ferramentas do servidor         | `{ success }`                                                                   |
| `DELETE /v2/mcp/{mcpId}`                     | Remove a conexão                        | `{ success }`                                                                   |

Corpo de `mcp/add` (todos obrigatórios, exceto `headers`):

```json
{
  "name": "CRM Bitrix24",
  "description": "Consulta do CRM do cliente",
  "mcpUrl": "https://api.exemplo/mcp",
  "urlType": "STREAMABLEHTTP",
  "authType": "HEADERS",
  "headers": { "Authorization": "Bearer <credencial do agente>" }
}
```

- `urlType`: `SSE` | `STREAMABLEHTTP`. `authType`: `NO_OAUTH` | `OAUTH` | `HEADERS`.
- Erros documentados: só `400 { error }` e `403 { error }` (token), como no resto da API.

### Lacunas (validar empiricamente)

1. O OpenAPI de `mcp/add` declara o parâmetro de caminho como `mcpId`, mas a rota usa `{agentId}`. Tratamos como erro de documentação: o valor é o id do agente.
2. Formato de `headers` não especificado (objeto chave → valor presumido). **Confirmado em staging (2026-10-19):** `mcp/add` com `authType: HEADERS` e `headers: { Authorization: "Bearer …" }` conecta, e o cabeçalho chega em `initialize`, `GET` e `tools/list`.
3. Se as ferramentas já vêm ativas após `mcp/add` ou precisam de `.../active` (o app lista e ativa as que vierem inativas).
4. Não há rota para listar as conexões MCP de um agente: o app precisa guardar o `id` devolvido por `mcp/add`.
5. **Painel do GPTMaker conecta pelo navegador (hipótese, 2026-10-19):** com a conexão criada pela API funcionando, o painel mostrou `Error: error on connect with mcp server` sem nenhuma requisição chegar à API, o que é compatível com bloqueio de CORS no navegador. O `/mcp` passou a aceitar qualquer origem (`backend/src/shared/http/cors.ts`); a autenticação é por token no cabeçalho, sem cookie.
6. **O que o GPTMaker envia na chamada da ferramenta** (cabeçalhos, `_meta`, identificador do chat ou do contato): não documentado; respondido empiricamente abaixo (nada é enviado).

## Comparação com as intenções `BITRIX`

As intenções já são ferramentas HTTP do agente, criadas pela API, e o GPTMaker substitui variáveis no corpo: `{{chat_id}}` (`public-api-<agente>-<tenantId>:<diálogo>`), `{{contact_name}}` e `{{contact_phone}}` (ver `bitrixRequestBody` em `backend/src/modules/intentions/intention.service.ts`). Ou seja, numa intenção a conversa é identificada de forma garantida; no MCP, não (ver abaixo).

## O que o GPTMaker envia (tarefa 1.1, capturado em 2026-10-15)

Servidor de eco (Streamable HTTP, sem estado, autenticação `HEADERS`) conectado a um agente de teste e exercitado em conversas reais.

- **Cliente**: `clientInfo: { name: "GPT Maker MCP Connector", version: "1.0.0" }`, `protocolVersion: 2025-06-18`, `capabilities: {}`, `user-agent: node`.
- **Na conexão**: `initialize` → `notifications/initialized` → `GET /mcp` (tenta abrir SSE; 405 é aceito sem erro) → `tools/list`. A lista de ferramentas só é relida na conexão ou em `GET /v2/mcp/{mcpId}/sync-tools`: mudar nome, descrição ou esquema de uma ferramenta exige sincronizar.
- **A cada chamada de ferramenta**: nova sequência `initialize` → `notifications/initialized` → `GET /mcp` → `tools/call`. Não há reuso de sessão (`mcp-session-id` ausente), e um servidor sem estado é o ajuste natural.
- **Autenticação**: o cabeçalho cadastrado em `headers` chega intacto (`Authorization: Bearer …`).
- **Identificação da conversa: nenhuma.** O `tools/call` traz só `name` e `arguments`: sem `_meta`, sem cabeçalho de chat, contato, agente ou `contextId`. Os únicos cabeçalhos além do protocolo são os do proxy (Cloudflare).
- **Argumentos preenchidos pelo modelo**: em "qual o status da minha proposta?", o agente chamou `consultar_cliente` com `{ telefone: "<número do cliente>" }`, sem `conversa`.
- Origem das chamadas observada: IP `144.22.231.86` (não documentado; não usar como controle de acesso).

Conclusão para o design (S4): a camada 1 (identificador nativo) não existe. Restam a referência injetada pelo canal, o telefone/e-mail como argumento, ou a intenção `BITRIX`, que recebe `{{chat_id}}` garantido.

## Conexões MCP do cliente (change `agent-mcp-connections`)

O cliente conecta os próprios servidores MCP ao agente no ThinkFlow (agente → "Conexões MCP"), sem usar o painel do GPTMaker.

- **Rotas** (`/app/agents/:agentId/mcp-connections`): `GET` lista; `POST` cria; `PUT /:id` edita; `DELETE /:id` remove; `GET /:id/tools` lista as ferramentas; `PUT /:id/tools/:toolId` com `{ active }` ativa/desativa; `POST /:id/sync` relê as ferramentas do servidor. Escrita exige a permissão de gestão; agente ou conexão de outro tenant responde 404.
- **O que o cliente informa**: nome, descrição (orienta o agente sobre quando usar), URL `https`, transporte (`STREAMABLEHTTP` ou `SSE`) e, se preciso, cabeçalhos de autenticação. `OAUTH` não é suportado na v1. URL `http`, `localhost` e IPs privados são recusados (em desenvolvimento, `http` é aceito).
- **Segredos**: os cabeçalhos ficam cifrados (`FieldCipher`) em `agent_mcp_connection.headers_encrypted`; a API devolve só os nomes. Na edição, cabeçalho enviado sem valor mantém o atual.
- **Fonte de verdade**: a tabela `agent_mcp_connection`, porque o GPTMaker não lista as conexões de um agente. Conexões criadas direto no painel do GPTMaker não aparecem no ThinkFlow. A conexão MCP do CRM (`agent_crm_access`) é separada e não entra nesta lista.
- **Edição**: sem `PUT` no GPTMaker, o app cria a conexão nova, troca o `id` e só então remove a antiga; se a criação falhar, a antiga continua.
- **Ferramentas**: as que o usuário desativa ficam registradas em `disabled_tools` e são reaplicadas ao recriar ou sincronizar. Ferramentas que surgem numa sincronização nascem desativadas.
- **Ainda a confirmar em staging** (tarefa 1.1): se as ferramentas já nascem ativas após `mcp/add`, o corpo exato das respostas de `active`/`inactive`/`sync-tools` e o erro ao remover uma conexão inexistente (o código trata `404` como "já removida").
