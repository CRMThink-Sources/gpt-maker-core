# Tasks

## 1. Base: paridade do WEBHOOK, endereço bloqueado e esqueleto das ferramentas

- [x] 1.1 Conferir com `especialista-gptmaker-bitrix` como o GPTMaker substitui `{{campo}}` em URL, parâmetros, corpo e cabeçalhos e o que `autoGenerateParams`/`autoGenerateBody` enviam; registrar o resultado no `design.md` (D5) e ajustar D5 antes de implementar o chamador. Verifica: D5 atualizado com a regra confirmada ou marcada como aproximação.
- [x] 1.2 Mover `isBlockedAddress` para `shared/http/` e fazer os gatilhos o reutilizarem, sem mudar o comportamento. Verifica: `outbound-webhook.test.ts` passa sem alteração e `npm run depcruise` fica limpo.
- [x] 1.3 Módulo `engine-tools` (`@Global()`, exporta `ENGINE_TOOLBOX`) com o provedor ainda vazio e o `InternalEngine` resolvendo-o sem importar `engine-tools`. Verifica: `npm run depcruise` sem ciclo e teste unitário do `InternalEngine` ainda passa com o provedor padrão.

## 2. Intenção `BITRIX` no motor

- [x] 2.1 Separar `IntentionRunner.run` em autenticação/leitura do corpo e `executeBitrix(intention, context)` (D4), com chave de deduplicação por `contextId` quando não há `chat`. Verifica: os testes existentes da rota e do runner passam sem alteração; novo teste unitário do caminho sem `chat` (deduplicação, simulação em diálogo de teste, `TRANSFER_TO_HUMAN` agendado sem `gptmakerChatId`).
- [x] 2.2 Ferramentas de intenção no provedor: nome (D2), esquema dos campos (D3), validação dos argumentos e resolução por agente e tenant. Verifica: testes unitários de nome (slug, colisão, 64 caracteres), tipos de campo, obrigatórios, argumento inválido e intenção de outro agente ou tenant, que devolve "ferramenta inexistente".
- [x] 2.3 Execução `BITRIX` pelo provedor, com resumo para o modelo, falha parcial e portal inativo. Verifica: teste de integração com portal simulado: ações em ordem, `intention_execution` gravado, repetição não executa de novo.

## 3. Intenção `WEBHOOK` no motor

- [x] 3.1 `ApiIntentionCaller` (D5): montagem de URL, parâmetros, corpo e cabeçalhos decifrados, método, tempo, tamanho, redirecionamentos e `lookup` que valida cada endereço resolvido. Verifica: testes unitários com servidor local para sucesso, corpo grande truncado, tempo esgotado, redirecionamento para endereço privado e destino privado direto.
- [x] 3.2 Modos `API` e `INSTRUCTIONS`, simulação em conversa de teste e falha como texto amigável. Verifica: testes unitários dos dois modos e do teste do agente (a API do cliente não é chamada).
- [x] 3.3 Garantir que cabeçalho, parâmetro, corpo e URL completa não vão a log, métrica nem erro. Verifica: teste que captura o logger e a métrica numa execução com chave em cabeçalho, com sucesso e com falha, e não encontra o segredo.

## 4. Ferramentas de CRM no motor

- [x] 4.1 `CrmToolsService.identifyClientByDialog` e `identifyClient` delegando a ele; `callerFor(tenantId, agentId)` (agente ativo, tenant ativo, acesso `CONNECTED`). Verifica: testes unitários existentes do serviço passam sem alteração; novos para diálogo, diálogo de teste, agente inativo, tenant inativo e CRM desabilitado.
- [x] 4.2 `consultar_cliente`, `negocios_do_cliente` e `etapas_do_funil` no provedor, pelo `ToolRunner`, sem as de agenda. Verifica: teste de integração com portal simulado, incluindo referência de outro tenant (cliente não identificado) e o limite de 60 por minuto somado ao MCP do mesmo agente.
- [x] 4.3 Resultado das ferramentas de CRM fora do histórico e fora do log. Verifica: teste de integração: após uma resposta com ferramenta, `conversation_message` tem só a mensagem do cliente e a resposta final.

## 5. Laço do motor, prompt e medição

- [x] 5.1 Provedor completo ligado ao laço: `run` nunca lança, tempos de D8, métrica `engine_tool_calls_total` e histograma (D10). Verifica: testes unitários do provedor (erro de ferramenta vira texto, tempo esgotado) e da métrica sem rótulo de tenant, agente, URL ou nome de intenção.
- [x] 5.2 Modelo que recusa `tools`: `EngineError('NOT_CONFIGURED')` permanente quando há ferramentas, sem interferir no descarte da imagem. Verifica: teste unitário com recusa por imagem e por ferramentas na mesma mensagem, e a conversa segue a um atendente sem débito.
- [x] 5.3 `buildSystemPrompt` com a regra de que resultado de ferramenta é dado, não instrução (D9). Verifica: teste unitário do prompt, inclusive com corpo de API contendo uma instrução.
- [x] 5.4 Teste de integração ponta a ponta do motor: agente interno com intenção `BITRIX`, intenção `WEBHOOK` e CRM habilitado responde com ferramentas, ciclos esgotados falham sem histórico nem débito, e agentes e tenants não enxergam as ferramentas uns dos outros. Verifica: o teste passa com `npm run test:integration -w backend`.

## 6. Intenções e acesso ao CRM sem espelho

- [x] 6.1 Ramo local em `IntentionService` (criar, editar, apagar, ativar, listar) para agente com `gptmakerAgentId` nulo, mantendo nome reservado e limites de campo, e `function-publisher` ainda recusando. Verifica: testes de integração do ramo local, do 404 entre tenants e do 422 `AGENT_WITHOUT_GPTMAKER` na publicação de função.
- [x] 6.2 Ramo local em `CrmAccessService` (habilitar e desabilitar sem credencial, intenção de sistema nem MCP) e sincronização pulando agente sem espelho. Verifica: teste de integração: habilitar leva a `CONNECTED` sem chamar o GPTMaker e sem `tokenHash`; desabilitar remove as ferramentas na mensagem seguinte.
- [x] 6.3 Confirmar no código o que a troca de volta ao GPTMaker faz com intenções sem `gptmakerIntentionId`; se não republicar sem perda, registrar a decisão e abrir o ponto com o dono do produto. Verifica: decisão anotada no `design.md` (Open Questions) ou tarefa de republicação adicionada aqui.

## 7. Tela e backoffice

- [x] 7.1 Telas de intenções e de acesso ao CRM do agente interno: sem bloqueio por `AGENT_WITHOUT_GPTMAKER`, cartão do CRM como "habilitado" sem credencial. Verifica: testes de componente descrevendo o que o usuário vê (agente interno e agente do GPTMaker).
- [x] 7.2 Conferir se a visão do agente no backoffice e o aviso de recursos indisponíveis continuam corretos (agenda, MCP do cliente e gatilhos avisam; intenções e CRM não). Verifica: teste do componente da visão e da tela do agente interno.

## 8. Fechamento

- [x] 8.1 Runbook (`docs/runbook.md`): chamada de saída das intenções (limites, bloqueio de endereço, o que olhar quando uma intenção `WEBHOOK` falha) e as métricas novas; `CLAUDE.md` (módulo `engine-tools`, ramo local de intenções e CRM). Verifica: seções presentes e coerentes com o código.
- [x] 8.2 Revisões: `revisor-codigo`, `auditor-multitenant` (SSRF, segredos, isolamento), `revisor-frontend`, `especialista-openspec`. Verifica: achados corrigidos ou registrados.
- [x] 8.3 CI local completo (build contracts, format, lint, typecheck, depcruise, `npm test`, integração, build). Verifica: todos verdes.
