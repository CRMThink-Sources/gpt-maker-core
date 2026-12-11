# Proposal

## Why

No GPTMaker o cliente abre o menu **Chats**, vê as conversas e, em cada resposta do agente, consulta quais treinamentos foram usados e que ação o agente executou, com o retorno da API. No motor interno nada disso existe: a base de conhecimento só alimenta o prompt (nenhum trecho usado é gravado), `engine_tool_call` guarda só metadados de propósito (sem argumentos nem retorno) e `intention_execution` guarda um resumo. Sem esse rastro o cliente não consegue entender por que o agente respondeu o que respondeu, e o suporte não diagnostica casos como "o `registrar_qualificacao` comentou no negócio certo?" sem entrar no servidor e rodar SQL.

## What Changes

- O motor interno passa a gravar, **por resposta do agente**, um rastro: os trechos da base de conhecimento usados (treinamento, distância e trecho) e cada ferramenta executada (origem, nome, argumentos, retorno, resultado e duração). Argumentos, retorno e trechos ficam cifrados (`FieldCipher`) e truncados; a gravação não espera nem derruba a resposta.
- O rastro acompanha a vida da mensagem do assistente: sai junto com ela na retenção do histórico (`ENGINE_HISTORY_RETENTION_DAYS`). Não há histórico retroativo.
- **Portal (`/app`)**: nova tela de conversas do agente (lista de diálogos e mensagens) com uma janela por resposta mostrando treinamentos usados e ações com o retorno da API. Só agente de motor interno, só do tenant da sessão; agente de outro tenant responde 404.
- **Backoffice (`/admin`)**: aba de conversas na ficha do agente com a mesma janela. O operador vê o texto das mensagens e o retorno bruto das APIs, com auditoria gravada **antes** de responder e erro 503 se a auditoria falhar. **BREAKING** em relação à regra atual de que o backoffice nunca expõe texto de conversa: a exceção vale só para essa aba auditada. `CLAUDE.md` e a spec `agent-admin-view` são atualizados.
- A busca de conhecimento passa a informar de onde veio cada trecho, sem mudar quais trechos entram no prompt.
- O **nome do contato** passa a ser guardado (cifrado, em `dialog_state`) a cada resposta do canal e aparece na lista e no cabeçalho de cada conversa, no portal e no backoffice. Como o nome é dado de cliente final, a **lista do backoffice também passa a ser auditada** (`agent.chats.view`). O nome é apagado quando o diálogo perde a última mensagem pela retenção.

## Capabilities

### New Capabilities
- `agent-response-trace`: gravação, cifra, truncamento, vínculo com a mensagem e retenção do rastro de cada resposta do motor interno (trechos usados e ferramentas executadas com argumentos e retorno).
- `agent-chats`: conversas do agente no portal do cliente (lista, mensagens e janela do rastro por resposta), restritas ao tenant da sessão e ao motor interno.

### Modified Capabilities
- `agent-admin-view`: nova aba de conversas com texto e rastro, auditada por `agent.chats.view` antes da resposta; a regra de nunca expor texto de conversa passa a ter essa exceção explícita. As abas de uso e de chamadas de ferramenta continuam sem texto nem auditoria.
- `agent-knowledge-base`: a busca informa a origem de cada trecho usado (treinamento e distância), sem alterar a seleção.

## Impact

- **Backend**: `engine` (`InternalEngine`, `ConversationHistoryRepository.append` devolvendo ids, gravação do nome do contato em `dialog_state` e sua limpeza na retenção), `engine-tools` (`ToolRunResult` com o rastro da chamada), `knowledge` (resultado da busca com origem), nova tabela e migration, rotas do portal e do backoffice, `backoffice` (`AgentAdminService`, auditoria).
- **Contracts**: tipos e schemas das respostas de conversas e do rastro.
- **Frontend**: telas e janela no `/app/agents/[id]` e na ficha do agente no `/admin`.
- **Privacidade**: passa a existir dado do cliente final (argumentos e retornos de ferramenta) em repouso; vai cifrado, truncado, filtrado por `tenantId` e com a mesma retenção do histórico.
- **Documentação**: `CLAUDE.md` e `docs/runbook.md` (retenção e a nova auditoria).
- Sem efeito em agentes do GPTMaker, em débito de créditos nem em `engine_tool_call`.
