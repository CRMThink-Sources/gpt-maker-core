# MCP no motor interno

Conexões MCP do cliente usadas pelo agente de motor interno (change `mcp-no-motor-interno`, specs
`engine-mcp-connections` e `engine-mcp-oauth`). O ThinkFlow conecta no servidor do cliente com o
cliente do SDK `@modelcontextprotocol/sdk`; o agente com espelho no GPTMaker continua usando o
caminho do GPTMaker (`docs/gptmaker-mcp.md`).

## Saída de rede (design D4)

Toda requisição ao servidor do cliente (transporte MCP e, depois, as chamadas do OAuth) passa pela
`fetch` de `backend/src/shared/http/guarded-fetch.ts`:

- cada IP resolvido é validado **na conexão** e a conexão é feita nesse mesmo IP (fecha o DNS
  rebinding); IP literal é conferido antes, porque não passa pelo `lookup`;
- redirecionamento é seguido a mão, no máximo 3 saltos, revalidado a cada salto; para outra origem
  só vai sem cabeçalhos de credencial e só para `GET`/`HEAD` (POST em outra origem é recusado);
- o corpo da resposta vem em fluxo (o SSE precisa), sem teto de bytes; tempo e cancelamento são do
  `AbortSignal` de quem chama;
- as intenções de API (`ApiIntentionCaller`) usam o mesmo `lookup` e a mesma checagem de literal,
  mas mantêm o cliente próprio (corpo truncado em 64 KB).

### Resultado do spike (tarefa 1.1)

A `fetch` global (undici) não aceita `lookup`, então a peça é feita sobre `node:http(s)` com
`agent: false` e devolve um `Response` web (`Readable.toWeb`). Verificado em
`guarded-fetch.mcp.test.ts`, contra um servidor MCP de eco:

| Transporte                          | Lista e chama a ferramenta | Destino interno |
| ----------------------------------- | -------------------------- | --------------- |
| Streamable HTTP (resposta em fluxo) | sim                        | recusado        |
| SSE                                 | sim                        | recusado        |

Não foi preciso `undici` (hoje só dependência de desenvolvimento do `testcontainers`): nenhuma
dependência nova de produção para a rede.

## Como funciona

- **Modo local**: o agente sem `gptmakerAgentId` guarda as conexões na mesma tabela
  (`agent_mcp_connection`, com `gptmaker_mcp_id` nulo) e no mesmo cartão do portal. `AgentMcpService`
  escolhe o ramo por agente (`hasGptmakerId`); o do GPTMaker não muda.
- **Cadastro**: o ThinkFlow conecta no servidor, lista as ferramentas e grava uma foto
  (`tools_snapshot`, até o teto de ferramentas e de tamanho de esquema; o excedente marca
  `tools_truncated`). Ferramentas novas nascem **inativas** (`disabled_tools`): o cliente ativa as que
  quer. "Sincronizar" lê de novo e mantém a escolha anterior.
- **Conversa**: `EngineToolboxService` oferece as ferramentas ativas de conexões `CONNECTED` como
  `mcp_<conexão>_<ferramenta>` (até 64 caracteres; sufixo de hash em colisão; nomes de CRM e de
  intenção são reservados). A chamada abre uma conexão, executa e fecha (cliente sem estado). Os
  argumentos são validados contra o esquema da ferramenta antes de sair; o erro devolvido ao modelo
  lista só caminhos de campo, nunca valores.
- **Resultado**: texto concatenado (ou o `structuredContent` em JSON quando não há texto), truncado, e
  nunca reaproveitado entre chamadas iguais (`reusable: false`). Falha, tempo (20 s no cliente,
  21 s no `EngineToolboxService`) e indisponibilidade viram um texto genérico: o modelo nunca vê URL,
  cabeçalho nem mensagem do servidor.
- **Registro**: cada execução grava `engine_tool_call` com origem `mcp` (sem argumentos nem retorno) e
  entra no rastro da resposta. Nome `mcp_*` inventado pelo modelo vira `unknown`, sem gravar o nome.
- **Chat de teste**: chama o servidor de verdade (sem simulação). O portal avisa que o que a
  ferramenta faz no servidor acontece mesmo.

## Estados da conexão

| Estado            | Significado                                                  | Sai por                          |
| ----------------- | ------------------------------------------------------------ | -------------------------------- |
| `CONNECTED`       | Lista e chama ferramentas                                    | —                                |
| `ERROR`           | Falhou ao conectar ou sincronizar                            | "Sincronizar" ou editar          |
| `PENDING_AUTH`    | OAuth cadastrado, falta o cliente autorizar                  | "Autorizar" (callback concluído) |
| `REAUTH_REQUIRED` | O provedor recusou a renovação ou o servidor recusou o token | "Autorizar" de novo              |

Só `CONNECTED` oferece ferramentas ao modelo.

## OAuth (specs `engine-mcp-oauth`)

Só no agente de motor interno; o agente espelhado no GPTMaker recusa `OAUTH` com 422 até a change
`agent-mcp-oauth`. O ThinkFlow conduz tudo com o `auth()` do SDK: descoberta (RFC 9728/8414), registro
dinâmico de cliente, PKCE (cliente público) e renovação.

1. Cadastro com `OAUTH` cria a linha em `PENDING_AUTH` e devolve `authorizationUrl`; o portal abre a
   janela do provedor. Se o servidor não oferece OAuth com registro automático, a linha não fica salva
   (`MCP_OAUTH_UNAVAILABLE`).
2. O provedor volta em **`GET {API_PUBLIC_URL}/oauth/mcp/callback`**, rota pública e fora do `/mcp`
   (que tem CORS aberto). Ela só age pelo `state` (32 bytes aleatórios, guardado como SHA-256,
   uso único consumido de forma atômica, validade de 30 minutos); tenant, conexão e origem do portal
   vêm da linha do fluxo, nunca da requisição. Limite de 30 retornos por IP por minuto.
3. A página de retorno é HTML mínimo que não reflete a URL, com `Cache-Control: no-store`,
   `Referrer-Policy: no-referrer` e CSP. Ela avisa a janela do portal por `postMessage` só se a origem
   estiver em `FRONTEND_ORIGINS` (e o portal confere `event.origin` e `event.source`); o aviso diz só
   "connected" ou "failed".
4. Tokens, informação do cliente e verificador PKCE ficam cifrados em `agent_mcp_oauth`. A renovação
   roda sob trava Redis por conexão (`mcp:oauth:refresh:<id>`): se o provedor recusa (`invalid_grant`),
   a conexão vai a `REAUTH_REQUIRED`; erro de rede ou 5xx não muda o estado.
5. Remover a conexão tenta revogar o token (RFC 7009, só se o provedor anunciou e em `https`); a
   falha não impede a remoção. Mudar URL ou tipo volta a `PENDING_AUTH` e descarta os tokens. O job
   `mcp-oauth-cleanup` (horário) descarta verificador e `state` de fluxos que expiraram.

**Redirect por ambiente**: o provedor registra `redirect_uris` com o `API_PUBLIC_URL` do ambiente na hora
do cadastro dinâmico; staging e produção registram clientes distintos. Todo endereço do provedor
(autorização, token, revogação) precisa ser `https` (em `development` aceita `http`) e passa pela mesma
`fetch` protegida.

**Logs**: `code` e `state` são mascarados na URL do log de requisição (`redactUrlToken`) e no log de
acesso do Caddy (`infra/edge/site.caddy.tmpl`). Nenhum log tem URL, cabeçalho, token nem corpo.

## Limites e pendências

- Um servidor MCP por conexão; sem pool nem sessão persistente (cada chamada reconecta).
- Argumentos validados com `z.fromJSONSchema`; esquema que o conversor não entende não bloqueia (o
  servidor valida).
- A conferência do `iss` (RFC 9207) no retorno não foi implementada: o `state` é único por conexão e
  guardado como hash, o que cobre o ataque de mistura de provedores na prática.
- O limite do callback usa o último item de `X-Forwarded-For` (o IP que o Caddy acrescenta), porque
  a API não usa `trust proxy`.
- Fora do escopo: `client_credentials`, cliente OAuth pré-registrado e MCP do GPTMaker com OAuth.
- Os testes de integração com banco (cadastro, remoção em cascata, isolamento por tenant) dependem de
  Docker e ainda não rodaram; o filtro do Caddy também não foi validado em staging.
