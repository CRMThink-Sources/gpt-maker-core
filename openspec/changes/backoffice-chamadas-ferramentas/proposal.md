# Proposal

## Why

Quando o agente de motor interno diz "já registramos a sua qualificação", ninguém consegue confirmar, sem acesso ao servidor, se ele chamou mesmo a ferramenta (criar lead, consultar CRM, chamar a API do cliente) nem como ela terminou. Hoje só a falha vira log (`ferramenta falhou`); o sucesso, a duração e o resultado ficam apenas em uma métrica sem tenant nem agente. O suporte depende de quem tem acesso ao Droplet, o log some com a rotação e não dá para filtrar por portal, agente ou período. Agora que o motor interno está no staging e vai para piloto, essa visibilidade é o que separa "o agente prometeu" de "o agente fez".

## What Changes

- O motor interno passa a gravar, no banco, **um registro por ferramenta executada**: tenant, agente, origem (`bitrix`, `api`, `crm`, `unknown`), nome da ferramenta, resultado, duração, origem da conversa (`channel` ou `test`), chave da mensagem e data. **Nunca** argumentos, retorno, texto da conversa nem dados do cliente final.
- A gravação é de melhor esforço: falhar ao gravar não pode atrasar nem derrubar a resposta ao cliente.
- Retenção própria por job do worker, no mesmo molde de `conversation-retention`, com prazo configurável.
- A ficha do agente no backoffice ganha uma aba **Chamadas de ferramenta**, somente leitura: resumo por origem e resultado no período e lista das chamadas mais recentes, com filtros por origem, resultado, origem da conversa e período.
- A chave da mensagem permite relacionar a chamada com a linha de uso (`engine_usage`) da mesma resposta, sem expor a conversa.
- O log `ferramenta executada` (já em `feat/log-ferramentas-motor`) continua, para quem opera o servidor.

## Capabilities

### New Capabilities

- `engine-tool-call-log`: registro persistente, por tenant e agente, de cada ferramenta executada pelo motor interno (campos permitidos, ausência de conteúdo do cliente, gravação sem efeito na resposta e retenção).

### Modified Capabilities

- `agent-admin-view`: nova exigência de aba somente leitura com as chamadas de ferramenta do agente, resumo e filtros, sem registro `agent.view` porque a resposta não traz conteúdo do cliente.

## Impact

- **Backend:** nova tabela `engine_tool_call` (migration nova, índice por tenant, agente e data); gravação no `EngineToolboxService` (módulo `engine-tools`); job de retenção no worker; endpoint `GET /admin/tenants/:id/agents/:agentId/tool-calls` em `backoffice` (`@AdminAuth`, agente de outro tenant responde 404); variável de ambiente de retenção.
- **Contratos:** tipos e schemas de resposta em `@gptmaker/contracts`.
- **Frontend:** aba nova na ficha do agente em `/admin` (com testes).
- **Banco:** volume pequeno (uma linha por chamada), com retenção; sem dado sensível, então sem `FieldCipher`.
- **Dependências:** `motor-intencoes-crm` (ferramentas do motor) já está no código; esta change não altera o comportamento das ferramentas.
