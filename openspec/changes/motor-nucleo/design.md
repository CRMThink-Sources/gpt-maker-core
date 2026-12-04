# Design

## Context

Hoje `ConversationService.ask` (`modules/channel`) é o único ponto do canal que fala com o GPTMaker (`POST /agent/{id}/conversation`, `contextId = tenantId:dialogId`). O gate (`InboundGate`) decide encaminhar e devolve um `ForwardTarget` com `gptmakerAgentId` e `modelCode`; `ReplyPublisher` publica no Bitrix, grava `message_log` e emite `usage.response`; `usage-debit.consumer` debita `ai_model.creditsPerResponse` com chave idempotente `msg:<id>`. O tipo `GptMakerConversationResponse` vaza para `reply-format`, `reply-publisher` e `conversation.service`. `agent.gptmakerAgentId` é `not null` e o `GptMakerClient` é injetado direto em cerca de oito serviços. O `ai_model` já tem `provider` (`gptmaker`|`openrouter`), preço por token e `contextLength`; a guarda `INTERNAL_ENGINE_AVAILABLE = false` (`models/internal-model-guard.ts`) impede o uso de modelo interno. O `OpenRouterClient` (cockatiel) lê o catálogo público; não há cliente de chat.

Motivação, escopo e requisitos: `proposal.md` e `specs/`. Desenho geral do motor, decisões D1 a D12 e a divisão em três changes: `docs/superpowers/specs/2026-12-04-motor-execucao-design.md`.

## Goals / Non-Goals

**Goals:**
- Um agente de modelo interno conversa pelo canal do Bitrix, com histórico, prompt do agente e imagem, medido e com débito fixo, atrás de uma chave de ambiente.
- Deixar os pontos de extensão prontos para `motor-conhecimento` (trechos no prompt) e `motor-intencoes-crm` (ferramentas no laço), sem implementá-los.

**Non-Goals:**
- Base de conhecimento, intenções, ferramentas de CRM, MCP do cliente, agenda, gatilhos, vídeo, áudio, lembrete, agrupamento de mensagens.
- Refatorar os oito serviços que usam o `GptMakerClient` além do necessário para `gptmakerAgentId` opcional.

## Decisions

### D1. Módulo `engine` com interface e resposta neutra
Novo módulo `modules/engine` (API pública pelo `index.ts`): `ConversationEngine.reply(input) → EngineReply`. `EngineReply = { message, images[], audios[], documents[], usage? }`, tipo neutro em `@gptmaker/contracts` quando for compartilhado, ou local ao módulo. `GptMakerEngine` embrulha o `sendMessage` atual (cache de resposta de 24 h e montagem de anexos migram sem mudar de comportamento); `InternalEngine` é novo. `ConversationService.ask` escolhe pelo `engine` do alvo. `reply-format` e `reply-publisher` passam a consumir `EngineReply`. O mapeamento `GptMakerConversationResponse → EngineReply` fica dentro do `GptMakerEngine`.
*Alternativa descartada:* manter o tipo do GPTMaker e adaptar o interno a ele; prenderia o motor novo ao formato do outro.

### D2. Motor derivado do provedor do modelo
O `ForwardTarget` ganha `engine` (`'gptmaker' | 'internal'`), calculado no gate a partir do `provider` do `ai_model` do agente. Nenhum campo novo no agente. O gate já lê o modelo; a decisão é por mensagem (spec "Motor definido pelo modelo do agente"). `gptmakerAgentId` do alvo passa a ser opcional e só exigido quando `engine = gptmaker`.

### D3. `agent.gptmakerAgentId` anulável
Migration remove o `not null` (a unicidade permanece; vários `null` são permitidos). Serviços que assumem o id (agentes, treinamentos, intenções, MCP, funções, teste) passam a tratar `null` como "agente sem espelho no GPTMaker": operações de espelhamento são ignoradas para agente de motor interno, e retornam erro claro se alguém exigir o GPTMaker de agente que não o tem. Tipos no repositório e nas views refletem `string | null`.

### D4. Troca de modelo entre motores
Em `AgentService.update` (e na criação com modelo interno): modelo interno → motor interno, sem tocar o GPTMaker na criação; de interno para GPTMaker, se `gptmakerAgentId` é `null`, cria o agente no GPTMaker pelo mesmo caminho da criação atual (síncrono) e só então grava o novo `modelId`; falha ⇒ erro de domínio e nada muda (spec "Trocar o modelo entre motores"). De GPTMaker para interno, o agente do GPTMaker permanece (dormente). O corpo da troca exige a confirmação do aviso de contexto (campo do contrato) quando muda de motor.

### D5. Guarda por ambiente
`INTERNAL_ENGINE_AVAILABLE` (constante) é substituída por `INTERNAL_ENGINE_ENABLED` em `env.ts` (padrão `false`), lida pelo `InternalModelGuard`. Regras (`assignableProviders`, `isAssignable`, `assertAssignable`) viram funções do estado do ambiente. Mantidos: nunca padrão, nunca substituto, nunca enviado ao GPTMaker. Com a chave desligada, o comportamento é idêntico ao atual (teste de regressão).

### D6. Cliente de chat do OpenRouter
`OpenRouterChatClient` no módulo `models/openrouter` com o padrão do `OpenRouterClient`: `POST /chat/completions`, `Authorization: Bearer ${OPENROUTER_API_KEY}`, cockatiel (timeout, retry limitado só em falha transitória, circuit breaker), erros tipados `OpenRouterChatError` com `kind` (`VALIDATION`, `UNAUTHORIZED`, `RATE_LIMITED`, `UPSTREAM`, `INVALID_RESPONSE`, `TIMEOUT`). Toda chamada envia `provider.data_collection = 'deny'`. Validação da resposta com zod; extrai `choices[0].message`, `usage` (tokens) e o custo informado quando existir. A chave nunca entra em log, mensagem de erro nem resposta; o log do cliente registra só categoria e status. Sem a chave configurada, o `InternalEngine` falha com erro permanente claro na primeira chamada e a guarda mantém o motor desligado em produção.

### D7. `InternalEngine`
Passos: (1) carrega agente e modelo (já no alvo); (2) monta o prompt de sistema: nome/função/site/descrição/tipo, tom (`communicationType`), `behavior`, regras das settings, data e hora no fuso do agente; (3) carrega o histórico do diálogo e corta pelo orçamento de tokens (`contextLength` menos a reserva de saída, contagem aproximada por caracteres, sem dependência nova); (4) monta a mensagem do usuário (texto e, se houver imagem e o modelo suportar entrada de imagem, a parte multimodal); (5) chama o chat; (6) trata a resposta: aplica `splitMessages`, assinatura e emoji conforme as settings, grava as duas mensagens no histórico e devolve `EngineReply` com `usage`. Pontos de extensão: um provedor de contexto (`KnowledgeProvider`, hoje vazio) que devolve trechos para o prompt, e uma lista de ferramentas (hoje vazia) com o laço de ciclos já pronto (máximo configurável, padrão 5). As duas extensões ficam sem implementação neste corte.
Áudio recebido: o motor devolve `null` (ignorado) e registra log sem conteúdo (mesmo caminho do "sem texto nem anexo utilizável").

### D8. Settings do agente
Tabela de cumprimento no código (um mapa por setting): `splitMessages` (divide a resposta em mensagens por parágrafo/tamanho), `enabledEmoji` (instrução de prompt), `limitSubjects` (instrução de prompt com o limite), `signMessages` (assina com o nome do agente), `timezone` (data/hora do prompt), `enabledHumanTransfer` (habilita a transferência por limite e por falha; ferramenta de transferência vem na change de intenções), `maxDailyMessages` (limite diário), `onLackKnowLedge` (usado quando houver base, na change de conhecimento), `prefferModel` (o modelo). `enabledReminder` e `messageGroupingTime` não são suportados: a view do agente expõe a lista de não suportadas por motor para a tela avisar.

### D9. Histórico
Tabela `conversation_message` (`id`, `tenantId`, `agentId`, `dialogKey`, `role`, `content` via `FieldCipher`, `toolCalls`, `inputTokens`, `outputTokens`, `createdAt`), índices por `(tenantId, agentId, dialogKey, createdAt)` e por `createdAt` para a varredura de retenção. Sempre filtrado por `tenantId`. Job `conversation-retention` apaga o que passou de `ENGINE_HISTORY_RETENTION_DAYS` (padrão 90) em lotes. O teste do agente usa o diálogo de teste (`testContextId`) no mesmo histórico, sem chave especial; apagar a conversa de teste apaga as mensagens.
*Alternativa descartada:* guardar no Redis. A retenção é longa e o histórico precisa sobreviver a reinício.

### D10. Medição e débito
`UsageResponseEvent` ganha `usage` opcional (`engine`, `promptTokens`, `completionTokens`, `estimatedCostUsd`). O consumidor de débito continua debitando `creditsPerResponse` com a mesma chave idempotente; ao receber `usage`, grava `engine_usage` (`tenantId`, `agentId`, `modelId`, `messageId`, tokens, custo USD, `source`) com chave única por `messageId` (idempotente). Custo estimado = tokens × preço gravado do modelo (`pricePromptUsd`/`priceCompletionUsd`), com o custo informado pelo OpenRouter registrado à parte quando existir. Métrica Prometheus `engine_margin_loss_total` incrementa quando o custo estimado em reais (câmbio de `ai_pricing_setting`) supera o valor em reais dos créditos debitados.

### D11. Limites
`engine-limits` (Redis, contadores por agente e por tenant): tokens máximos por resposta (parâmetro do cliente de chat), ciclos máximos do laço, respostas por dia (`ENGINE_DAILY_LIMIT_*` por ambiente, e `maxDailyMessages` do agente quando menor). Ao estourar o diário: primeira vez no período responde a mensagem fixa neutra e, se `enabledHumanTransfer`, aciona `HumanHandoff`; marca o diálogo para não responder mais naquele período. O estouro não lança exceção ao consumidor da fila (é resultado do gate/motor, não falha), para não afetar outras partições.

### D12. Falhas
`isPermanentConversationError` passa a cobrir `OpenRouterChatError` de `VALIDATION`, `UNAUTHORIZED` e `INVALID_RESPONSE`; `RATE_LIMITED`, `UPSTREAM` e `TIMEOUT` são transitórios e seguem o retry da fila e depois a DLQ e o `DeliveryFailureHandler` (atendente, sem débito), como hoje.

### D13. Teste do agente
`AgentTestService` chama `ConversationEngine` (via o mesmo seletor) em vez do `GptMakerClient` direto, com o contexto de teste; o gate de saldo e o `usage.response` com `source: 'test'` permanecem. Agente de motor interno não chama o GPTMaker em nenhuma etapa do teste.

### D14. Portal e backoffice
Contrato do agente ganha `engine` e `unsupported` (lista de recursos não suportados no motor do agente). A tela do agente (`/app`) mostra o aviso e desabilita MCP do cliente, agenda e gatilhos quando `engine = internal`; o seletor de modelos lista internos liberados (motor ligado); a troca de motor mostra o aviso de contexto e pede confirmação. `/admin` mostra o motor de cada agente. Lógica pura em `lib/` com teste sem renderizar; telas com testes de componente.

## Risks / Trade-offs

- **Voltar ao GPTMaker sem contexto** → aviso e confirmação na troca (D4/D14); aceito pelo dono do produto.
- **Texto de conversa guardado pela primeira vez** → cifra, retenção, filtro por tenant, revisão com `auditor-multitenant`; política de privacidade pendente do dono do produto (não bloqueia, motor desligado em produção).
- **`gptmakerAgentId` nulo em código que o assume** → varredura de todos os usos, tipos `string | null` forçam o tratamento no compilador, testes de integração por serviço.
- **Contagem de tokens aproximada pode estourar o contexto** → reserva de segurança; erro `VALIDATION` do provedor vira falha permanente (nada debitado) em vez de loop.
- **Custo da CRMThink acima do crédito** → `engine_usage` e a métrica de margem desde o primeiro dia; débito fixo preservado.
- **Modelos que não aceitam `data_collection = deny`** → erro claro do provedor; o operador cadastra outro modelo.
- **Agente interno que cai para o modelo padrão do GPTMaker sem espelho** (downgrade de plano ou modelo removido, em `agent-plan-models.ts` e `model-catalog.service.ts`) → fica com `engine = gptmaker` e `gptmakerAgentId = null`; o `GptMakerEngine` lança `EngineError('NOT_CONFIGURED')` (permanente: DLQ e atendente, sem débito) até o operador trocar o modelo, o que cria o espelho (D4).
- **Modelo sem visão recebendo imagem** → o catálogo não informa suporte a imagem; o motor envia a imagem e, se o provedor recusar (`VALIDATION`), refaz a chamada só com o texto, em vez de falhar a conversa.

## Decisões da implementação (desvios e acréscimos ao desenho acima)

- **Cache da resposta e resolução do anexo ficam no `ConversationService`**, não no `GptMakerEngine` (D1): valem para os dois motores, evitam nova chamada ao modelo (e novos tokens) em retentativa e impedem dependência `engine` → `channel`.
- **`OpenRouterChatClient` fica em `models/openrouter`** (D6) e é injetado no `InternalEngine` pelo `ModelsModule`; `engine` importa `models` só pelo `index.ts`.
- **`maxDailyMessagesLimitAction`** (blocos de 30 s a 1 h, `BLOCK`, `TRANSFER`) também é setting do agente e vale para o `maxDailyMessages` próprio dele (D11): bloqueio temporário e `BLOCK` calam o agente; `TRANSFER` (padrão) avisa e transfere. Os limites protetivos da CRMThink seguem o desenho: aviso fixo uma vez por diálogo e período, depois transferência (se `enabledHumanTransfer`) ou silêncio.
- **Aviso de limite não é resposta do modelo**: `EngineReply.billable = false` publica a mensagem no Bitrix sem `usage.response` (sem débito nem uso); `EngineReply.handoff = true` faz o consumidor chamar o `HumanHandoff` depois de publicar.
- **`splitMessages`** vira instrução de prompt (mensagens curtas, um parágrafo por mensagem): o canal publica uma mensagem por resposta, com idempotência por mensagem de entrada. `signMessages` prefixa `*Nome:*`.
- **Custo estimado é calculado no consumidor de débito** (preço do modelo no momento do processamento), não no evento; o evento leva só tokens e o custo informado pelo OpenRouter.
- **Ciclos esgotados**: o laço de ferramentas para em `ENGINE_MAX_TOOL_ROUNDS` com `EngineError('NOT_READY')` (permanente), sem histórico nem débito. Retentativa da mesma mensagem conta uma vez no limite (`engine:counted:<messageId>`) e o aviso de limite guarda a mensagem que o levou (`engine:notice:*`) para ser refeito se o envio falhar.
- **`INTERNAL_ENGINE_ENABLED=true` exige `OPENROUTER_API_KEY`** na validação do ambiente.
- **`AvailableModel.engine`** vem da lista de modelos do portal e permite à tela avisar a troca de motor antes de enviar; o servidor continua exigindo `confirmEngineSwitch`.

## Migration Plan

1. Gerar a migration (`gptmaker_agent_id` anulável, `conversation_message`, `engine_usage`) com `npm run db:generate -w backend`; auditar com `guardiao-migracoes`. Mudanças aditivas e um `DROP NOT NULL`, sem reescrita de dados.
2. Deploy no staging com `INTERNAL_ENGINE_ENABLED=true` e uma `OPENROUTER_API_KEY`; validar: agente GPTMaker inalterado, agente interno conversa, histórico e retenção, débito fixo, troca de motor nos dois sentidos, limites.
3. Produção: `INTERNAL_ENGINE_ENABLED=false` (padrão). Rollback: redeploy da tag anterior; colunas e tabelas novas são ignoradas pelo código antigo; agente com `gptmakerAgentId` nulo existiria só se alguém o tivesse criado com o motor ligado, e o código antigo exige o id, por isso o motor só liga em produção depois das três changes e do piloto.

## Open Questions

- Valores iniciais dos limites diários por tenant e por agente: definidos no plano de operação, sem impacto em specs.
- Mensagem fixa de limite diário: texto em português neutro, definido na implementação (internacionalização do portal fica de fora).
