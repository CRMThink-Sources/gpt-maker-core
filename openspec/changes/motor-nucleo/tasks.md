# Tasks

## 1. Contratos, schema e ambiente

- [x] 1.1 Criar em `packages/contracts` os tipos e schemas zod: `EngineKind`, `AgentView` com `engine`, `unsupported` e `gptmakerAgentId` anulável, campo de confirmação de troca de motor na edição do agente. Verificar com `npm run build -w @gptmaker/contracts` e testes de schema (confirmação ausente ao mudar de motor, valores inválidos).
- [x] 1.2 Estender o schema: `agent.gptmaker_agent_id` anulável, tabelas `conversation_message` e `engine_usage` (índices de tenant/diálogo/data e unicidade de `messageId` em `engine_usage`). Gerar a migration com `npm run db:generate -w backend`, conferir que `git status backend/drizzle` mostra só a migration nova e auditar com `guardiao-migracoes`.
- [x] 1.3 Teste de integração da migration (Testcontainers): agentes existentes mantêm o id do GPTMaker; é possível gravar agente sem id; unicidade do id continua valendo entre os preenchidos; `engine_usage` recusa segunda linha da mesma mensagem. Exige Docker; sem Docker, deixar aberta até rodar `npm run test:integration -w backend`.
- [x] 1.4 Adicionar ao `env.ts` (com exemplo em `backend/.env.example`): `INTERNAL_ENGINE_ENABLED` (padrão `false`), `OPENROUTER_API_KEY` (opcional, segredo), `OPENROUTER_CHAT_TIMEOUT_MS`, `ENGINE_HISTORY_RETENTION_DAYS` (90), `ENGINE_MAX_TOOL_ROUNDS` (5), limites diários por tenant e por agente e tokens máximos por resposta. Verificar com teste unitário do parse do ambiente (padrões e valores inválidos).

## 2. Interface de motor e GPTMaker intocado

- [x] 2.1 Criar o módulo `engine` (`index.ts` como API pública) com `ConversationEngine`, `EngineReply`, `EngineInput` e o seletor por `engine`. Verificar com `npm run depcruise` e testes unitários do seletor.
- [x] 2.2 Implementar `GptMakerEngine` movendo para ele o `sendMessage`, a montagem de anexos e o cache de resposta de `ConversationService`, mapeando para `EngineReply`; `ConversationService.ask` passa a delegar ao seletor; `reply-format` e `reply-publisher` passam a consumir `EngineReply`. Verificar que os testes existentes do canal passam sem alteração de expectativa e que o teste de integração de mensagem de entrada com GPTMaker continua verde.
- [x] 2.3 Adicionar `engine` ao `ForwardTarget` calculado no gate a partir do `provider` do modelo do agente, com `gptmakerAgentId` opcional no alvo. Verificar com testes do gate (modelo GPTMaker ⇒ `gptmaker`; modelo interno ⇒ `internal`; troca de modelo entre duas mensagens muda o motor da segunda).

## 3. `gptmakerAgentId` opcional e troca de motor

- [x] 3.1 Tratar o id nulo em todos os serviços que usam o `GptMakerClient` (agentes, treinamentos, intenções, MCP do cliente, CRM, funções do agente, canal, teste, revisão): espelhamento ignorado para agente sem id e erro de domínio claro onde o GPTMaker for exigido. Verificar com `npm run typecheck` (tipos `string | null`) e testes unitários de cada serviço para o caso nulo.
- [x] 3.2 Implementar a troca de modelo entre motores em `AgentService`: criação já com modelo interno sem tocar o GPTMaker, interno → GPTMaker criando o agente lá de forma síncrona e atômica, GPTMaker → interno mantendo o agente dormente, confirmação do aviso de contexto. Verificar com testes de integração: troca nos dois sentidos, falha ao criar no GPTMaker mantém o modelo anterior, agente do GPTMaker não é apagado, ausência de confirmação é recusada.

## 4. Guarda por ambiente

- [x] 4.1 Trocar `INTERNAL_ENGINE_AVAILABLE` por `INTERNAL_ENGINE_ENABLED` em `internal-model-guard.ts` e nos pontos que a usam (listagem do portal, `resolveModel`, migração, padrão, substituto). Verificar com testes unitários e de integração: motor desligado ⇒ comportamento idêntico ao atual (regressão); ligado ⇒ atribuível e listado só para tenant com plano e liberação; nunca padrão, nunca substituto, nunca enviado ao GPTMaker.

## 5. Cliente de chat do OpenRouter

- [x] 5.1 Implementar `OpenRouterChatClient` (`POST /chat/completions`, chave por ambiente, `provider.data_collection = deny`) com cockatiel, erros tipados com `kind` e validação zod da resposta (mensagem, `usage`, custo informado). Verificar com testes unitários: sucesso, 4xx (permanente), 429/5xx/timeout (transitório), resposta inválida e que a chave não aparece em mensagem de erro nem em log.
- [x] 5.2 Ligar o cliente ao módulo `models` e ao `engine` por injeção e falhar com erro permanente claro quando a chave não estiver configurada. Verificar com teste de integração do módulo com servidor falso do OpenRouter (padrão de `test/support/openrouter.ts`).

## 6. Histórico das conversas

- [x] 6.1 Implementar o repositório e o serviço de histórico: gravar e ler mensagens por `(tenantId, agentId, dialogKey)` com conteúdo cifrado (`FieldCipher`), sempre filtrado por tenant, e corte por orçamento de tokens. Verificar com testes de integração: isolamento entre tenants com o mesmo diálogo, conteúdo cifrado no banco, corte mantendo as mais recentes.
- [x] 6.2 Implementar o job de retenção (`conversation-retention`, lotes, `ENGINE_HISTORY_RETENTION_DAYS`) registrado no worker. Verificar com teste de integração: mensagem de 91 dias é apagada, de 89 dias permanece, e um lote grande não bloqueia.

## 7. Motor interno

- [x] 7.1 Implementar a montagem do prompt de sistema (agente, tom, settings, data e hora no fuso) e o mapa de cumprimento das settings (`splitMessages`, `enabledEmoji`, `limitSubjects`, `signMessages`, `timezone`, `enabledHumanTransfer`, `maxDailyMessages`, `onLackKnowLedge`) com lista de não suportadas (`enabledReminder`, `messageGroupingTime`). Verificar com testes unitários puros por setting (prompt esperado, divisão e assinatura da resposta).
- [x] 7.2 Implementar `InternalEngine.reply`: histórico, mensagem do usuário com imagem multimodal quando o modelo suporta, chamada ao chat, laço de ciclos com máximo configurável (sem ferramentas neste corte), gravação do histórico e `EngineReply` com `usage`; áudio sem texto devolve `null` com log sem conteúdo; pontos de extensão `KnowledgeProvider` e ferramentas vazios. Verificar com testes de integração usando o OpenRouter falso: terceira mensagem considera as duas anteriores, histórico maior que o contexto, imagem, áudio ignorado, nunca chama o GPTMaker.

## 8. Medição, débito e limites

- [x] 8.1 Estender `UsageResponseEvent` com `usage` opcional e fazer o consumidor de débito gravar `engine_usage` de forma idempotente por mensagem, sem alterar o débito. Verificar com testes de integração: duas respostas com tokens muito diferentes debitam o mesmo número de créditos; reentrega não duplica linha nem débito; resposta do GPTMaker não grava `engine_usage`.
- [x] 8.2 Calcular o custo estimado pelo preço gravado do modelo e a métrica `engine_margin_loss_total` com o câmbio e o valor do crédito de `ai_pricing_setting`. Verificar com testes unitários (custo, margem positiva e negativa, preço zero).
- [x] 8.3 Implementar os limites (`engine-limits` no Redis): respostas por dia por agente e por tenant, ciclos e tokens por resposta; ao estourar o diário, mensagem fixa neutra uma vez, depois `HumanHandoff` se `enabledHumanTransfer` ou silêncio no período, sem exceção ao consumidor. Verificar com testes de integração dos cenários da spec, incluindo que outros agentes e tenants seguem respondendo.

## 9. Falhas e teste do agente

- [x] 9.1 Estender `isPermanentConversationError` para `OpenRouterChatError` (permanentes: `VALIDATION`, `UNAUTHORIZED`, `INVALID_RESPONSE`; transitórios retentados) e garantir DLQ, `DeliveryFailureHandler` e ausência de débito. Verificar com testes unitários da classificação e integração do consumidor: falha transitória reenfileira; esgotadas as tentativas segue para atendente; nada é debitado.
- [x] 9.2 Fazer o `AgentTestService` usar o seletor de motor com o contexto de teste, mantendo o gate de saldo e o `usage.response` com `source: 'test'`. Verificar com testes de integração: agente GPTMaker inalterado; agente interno não chama o GPTMaker; falha do motor gera erro recuperável sem débito.

## 10. Portal e backoffice

- [x] 10.1 Expor `engine` e `unsupported` na view do agente e no backoffice e ajustar a listagem de modelos do portal à regra por ambiente. Verificar com testes de integração HTTP (portal e `/admin`), incluindo 404 de agente de outro tenant.
- [x] 10.2 Frontend `/app`: avisos de recursos não suportados no agente interno (MCP do cliente, agenda, gatilhos, vídeo, áudio, lembrete, agrupamento), desabilitar os que não funcionam e confirmação com aviso de contexto na troca de motor, com lógica pura em `lib/`. Verificar com testes de componente e de lógica (aviso aparece só no agente interno; troca exige confirmação).
- [x] 10.3 Frontend `/admin`: mostrar o motor de cada agente. Verificar com teste de componente. Rodar `revisor-frontend`.

## 11. Fechamento

- [x] 11.1 Atualizar `CLAUDE.md` (módulo `engine`, chave `INTERNAL_ENGINE_ENABLED`, histórico e retenção) e `docs/runbook.md` (ligar o motor no staging, `OPENROUTER_API_KEY`, limites, métrica de margem, falhas do motor). Verificar relendo contra o comportamento implementado.
- [x] 11.2 Rodar o roteiro do CI (`npm run build -w @gptmaker/contracts`, `npm run format:check && npm run lint && npm run typecheck && npm run depcruise`, `npm test`, `npm run test:integration -w backend`, `npm run build`) e as revisões `revisor-codigo`, `guardiao-migracoes`, `guardiao-billing`, `auditor-multitenant` e `especialista-openspec`. Verificar que tudo passa (anotar falhas preexistentes já listadas no `CLAUDE.md`).
