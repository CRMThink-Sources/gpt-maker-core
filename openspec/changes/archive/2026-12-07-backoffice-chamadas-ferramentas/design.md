# Design

## Context

O `EngineToolboxService` (módulo `engine-tools`) executa as ferramentas do motor interno e, em `run`, já mede a duração e incrementa a métrica `engine_tool_calls_total` (sem tenant nem agente). Em `feat/log-ferramentas-motor` ganhou também o log `ferramenta executada`. O `EngineInput` traz `tenantId`, `agentId`, `messageId` (a mesma chave de `engine_usage`) e `source` (`channel` ou `test`), tudo o que o registro precisa. A ficha do agente no backoffice (`AgentAdminService`) já tem o padrão: rota `admin/tenants/:id/agents/:agentId`, `@AdminAuth()`, 404 para agente de outro tenant, consulta de uso sem `agent.view` porque não traz conteúdo do cliente. A retenção do histórico segue o molde de `ConversationRetentionJob` (cron horário, lock distribuído, lotes). Motivação em `proposal.md`.

## Goals / Non-Goals

**Goals:**
- Responder, pelo backoffice, "o agente chamou a ferramenta, quando, e como terminou?" sem acesso ao servidor.
- Nenhum conteúdo do cliente final no registro nem na tela.
- Custo zero para a latência da resposta e nenhuma falha de resposta por causa do registro.

**Non-Goals:**
- Guardar argumentos, retorno ou texto de conversa, nem mostrar a conversa (a regra de que o backoffice não expõe conversas continua).
- Alertas, gráficos de série temporal ou exportação; a métrica Prometheus continua sendo o canal de alerta.
- Registrar ferramentas do motor GPTMaker (ele executa as intenções por conta própria).
- Ligar a chamada a um diálogo ou ao Bitrix: só a chave da mensagem.

## Decisions

**D1. Tabela própria `engine_tool_call`, não reutilizar `engine_usage`.** Uma resposta pode ter zero ou várias chamadas, então é 1:N com `engine_usage`; somar em coluna esconderia qual ferramenta fez o quê. Colunas: `id`, `tenant_id`, `agent_id`, `kind` (`bitrix|api|crm|unknown`), `tool_name` (nulo em `unknown`), `outcome` (o conjunto fechado de `ToolOutcome`), `duration_ms`, `source` (`channel|test`), `message_id`, `created_at`. Índice `(tenant_id, agent_id, created_at)` (o btree é percorrido ao contrário na listagem mais nova primeiro) e `(created_at)` para a retenção. Sem `FieldCipher`: nada sensível. *Alternativa:* só log estruturado em arquivo; descartada porque o suporte não alcança o servidor e o filtro é ruim.

**D2. Nome só de ferramenta que existe.** O nome é gravado quando `dispatch` resolveu a ferramenta (CRM ou intenção ativa do agente); em `unknown` fica nulo. O nome que o modelo inventa pode repetir texto do cliente final. O log técnico `ferramenta executada` (já existente) corta o nome em 80 caracteres e fica fora desta regra por ser log de servidor, mas a gravação no banco e a tela seguem a regra mais estrita. *Alternativa:* gravar cortado; descartada por vazar texto livre para o backoffice.

**D3. Gravação sem esperar, de melhor esforço.** `run` dispara o `INSERT` sem `await` e com `.catch` que só loga (`registro de ferramenta não gravado`). Assim a resposta ao cliente não paga a latência nem herda a falha do banco. O custo é poder perder um registro se o processo cair no instante, aceitável para um registro de diagnóstico. *Alternativa:* `await` com timeout curto; descartada por adicionar latência a cada chamada sem ganho que justifique.

**D4. Quem grava.** Um `ToolCallRepository` no módulo `engine-tools` (já `@Global()`, com acesso ao `DB`). `backoffice` lê pelo `index.ts` do módulo, respeitando depcruise, sem ciclo (`engine` continua sem importar `engine-tools`).

**D5. Endpoint de leitura.** `GET admin/tenants/:id/agents/:agentId/tool-calls`, no `AgentAdminController`, com query validada por zod de `@gptmaker/contracts`: `from`, `to`, `kind`, `outcome`, `source`, `cursor`, `limit` (padrão 50, máx 200). Resposta: `{ measured, retentionDays, from, to, summary: [{kind, outcome, count, avgMs}], items, nextCursor }`; `retentionDays` deixa a tela avisar que um período anterior ao prazo de guarda aparece vazio por ter sido apagado, não por falta de chamadas. Paginação por cursor `(created_at, id)`, estável com inserções concorrentes. O resumo é um `GROUP BY` na mesma janela dos filtros. O período e o fuso reutilizam o que o endpoint de uso já usa. Agente inexistente ou de outro tenant: 404. Agente do motor GPTMaker: `measured: false`, sem itens (mesmo desenho do uso). **Sem `agent.view`**: a resposta só tem metadados.

**D6. Retenção.** Job no worker, molde de `ConversationRetentionJob` (cron horário, `DistributedLock`, lotes de 1000, teto de rodadas), apagando acima de `ENGINE_TOOL_CALL_RETENTION_DAYS` (padrão 30, inteiro positivo, como `ENGINE_HISTORY_RETENTION_DAYS`). Prazo menor que o do histórico porque é diagnóstico, não registro de negócio.

**D7. Aba no frontend.** Nova aba listada em `page.tsx` (`/admin`), componente `tool-calls-tab.tsx` ao lado de `usage-tab.tsx`, cliente em `lib/`. Mostra resumo por origem e resultado, filtros e lista paginada com "carregar mais". Texto de "sem registro para este motor" quando `measured` é falso.

## Risks / Trade-offs

- [Nome de intenção é texto do cliente da plataforma e pode conter algo sensível] → é o nome que ele mesmo deu e já aparece na ficha do agente (lista de intenções); fica fora de `agent.view` por esse motivo, registrado na spec.
- [Perda de registro por gravação sem espera] → aceitável para diagnóstico; a métrica e o log continuam contando tudo.
- [Crescimento da tabela] → uma linha por chamada, retenção de 30 dias, índice por data; sem conteúdo, linhas pequenas.
- [Chave da mensagem pode ser usada para correlacionar com outros sistemas] → é só um identificador opaco; não leva ao texto, que é cifrado e não é exposto.
- [Registro de `test` mistura volume] → coluna `source` e filtro; a lista padrão mostra os dois, rotulados.

## Migration Plan

1. Migration nova (`db:generate`), sem alterar migrations existentes; tabela vazia, sem backfill.
2. Deploy na ordem normal (API aplica a migration no start). A gravação começa assim que a API sobe; a leitura vem no mesmo deploy.
3. Rollback: reverter o deploy para a tag anterior; a tabela fica sem uso e pode ser apagada depois por migration própria. Nada na resposta ao cliente depende dela.

## Open Questions

- Mostrar na aba o link para a linha de uso da mesma resposta (`message_id`)? Hoje só mostramos a chave; o link pode vir depois sem mudar spec nem tarefas.
