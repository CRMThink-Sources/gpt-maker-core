# Design

## Context

- `GET /models` do OpenRouter devolve `supported_parameters` (lista de textos, ex.: `tools`, `tool_choice`, `reasoning`, `structured_outputs`) e `architecture.input_modalities` / `output_modalities`. `openrouter.normalize.ts` descarta tudo isso e `ai_model` guarda só a foto de preço e o contexto (spec `openrouter-models`).
- O `InternalEngine` oferece uma ferramenta por intenção ativa (spec `agent-engine-tools`). Modelo sem `tools` não consegue chamá-las, e hoje nada impede nem avisa.
- Atribuição de modelo a agente passa por `AgentService.resolveModel` (criação, edição) e por `ModelCatalogService.migrateAgents` (remoção de modelo). Intenções são criadas e editadas em `IntentionService` (ramo `createLocal`/`updateLocal` para agente de motor interno).
- `agents` não pode importar `intentions` (ciclo, depcruise). `AgentService` já lê tabelas pelo schema (ex.: `subscriptionState`), então pode contar `agent_intention` do mesmo jeito.
- Agentes e modelos existentes do GPTMaker não têm dado de capacidade e não podem ser afetados.

## Goals / Non-Goals

**Goals:**
- Guardar e mostrar as capacidades do OpenRouter por modelo interno, com a mesma lógica de foto + divergência do preço.
- Avisar (portal e backoffice) e bloquear (atribuição e intenção) quando se **sabe** que o modelo não suporta ferramentas e há intenção ativa.

**Non-Goals:**
- Inferir capacidades de modelos do GPTMaker.
- Bloquear por outras capacidades (raciocínio, imagem, resposta estruturada): são só informativas nesta change.
- Mudar custo, débito ou o comportamento do motor (o motor continua oferecendo as ferramentas como hoje).
- Preencher capacidades dos modelos já cadastrados sem ação do operador.

## Decisions

**D1. Três estados, nunca dois.** `supports_tools` é `boolean | null`: `true` (o OpenRouter informou `tools`), `false` (informou a lista e `tools` não está nela), `null` (desconhecido: modelo do GPTMaker, modelo anterior à mudança ou catálogo sem a lista). Só `false` bloqueia ou avisa. Alternativa descartada: `boolean not null default false`, que bloquearia todos os modelos já cadastrados.

**D2. Colunas em `ai_model`, não tabela nova.** `supports_tools boolean null`, `capabilities jsonb null` (`{ parameters: string[], inputModalities: string[], outputModalities: string[] }`) e `capabilities_snapshot_at timestamptz null`. A foto fica no cadastro, como o preço: o servidor lê o catálogo, a tela não envia nada. `supports_tools` é coluna própria para filtrar e checar sem abrir o jsonb. Sem `check` novo no banco; a regra do estado "informado vs. desconhecido" fica no `normalize`.

**D3. Normalização.** `normalizeCatalog` passa a devolver `capabilities: NormalizedCapabilities | null`. `null` quando `supported_parameters` está ausente ou não é lista; com a lista presente (mesmo vazia), `supportsTools = parameters.includes('tools')`. Modalidades inválidas viram lista vazia. A tela pede selos para `tools`, `reasoning`, `structured_outputs` e para imagem/arquivo/áudio nas modalidades de entrada; o resto não é mostrado.

**D4. Contratos.** `OpenRouterCatalogItem` ganha `capabilities`; a visão de modelo (backoffice) ganha `supportsTools`, `capabilities` e `capabilitiesDrift`. `ModelPriceDrift` não muda; a divergência de capacidades é um campo irmão, calculado por `detectCapabilitiesDrift` em arquivo próprio (ao lado de `price-drift.ts`), com a regra: sem catálogo, sem divergência; comparação por conjunto de parâmetros e modalidades; `lostTools` quando gravado `true` e atual `false`. A visão do agente ganha `toolsWarning: { activeIntentions: number } | null`.

**D5. Atualização junto com o preço.** `refreshPrice` passa a gravar também as capacidades. O dialog de atualização do backoffice abre quando há divergência de preço **ou** de capacidades; o operador confirma uma vez. O preço continua exigindo o custo confirmado; para divergência só de capacidades o custo atual é reenviado sem mudança (não gera linha em `ai_model_cost_history`).

**D6. Onde bloquear.** Um helper puro em `models` (`model-capabilities.ts`, exportado por `index.ts`): `lacksTools(model) => model.supportsTools === false`. Pontos de uso:
1. `AgentService.applyUpdate` e `createAgent`, depois de `resolveModel`: se `lacksTools(model)` e `count(agent_intention ativa) > 0`, `DomainError('MODEL_LACKS_TOOLS', ..., 422, { activeIntentions })`. Na criação não há intenção, então só vale na edição. Contagem pelo schema, sem importar `intentions`.
2. `ModelCatalogService.remove`: se o substituto `lacksTools` e algum agente migrado tem intenção ativa, recusa com `MODEL_LACKS_TOOLS` e `details.agents`, antes de inativar o modelo e migrar qualquer agente (nada migra).
3. `IntentionService.create`/`update`: com `active = true` e `lacksTools(modelo do agente)`, recusa com `MODEL_LACKS_TOOLS`. Inativa passa. O modelo do agente vem de `aiModel` pelo `agent.modelId`, lido pelo `ModelCatalogService` (API pública de `models`).

**D7. Aviso é calculado, não gravado.** `toolsWarning` sai na leitura do agente (`AgentService`), contando intenções ativas quando `lacksTools(modelo)`; sem coluna nova. Aparece no portal (tela do agente em `/app`) e na visão do agente do backoffice, que reaproveita a mesma visão. Cobre o caso em que o bloqueio não alcança: o operador atualizou as capacidades e o modelo perdeu `tools` com agentes já em uso.

**D8. Erro e mensagem.** Um só código, `MODEL_LACKS_TOOLS`, com mensagem em português que diz o que fazer ("troque o modelo ou desative as intenções"). O portal já exibe `error.message`.

**D9. Migration.** Só `ADD COLUMN ... NULL`, sem backfill: modelos existentes ficam `null`. Reversível apagando as colunas.

## Risks / Trade-offs

- **Catálogo muda sob o agente:** o OpenRouter pode retirar `tools` de um modelo. Mitigação: o aviso de divergência no backoffice e o `toolsWarning` no agente; não há bloqueio retroativo (o agente continua funcionando, só sem executar intenções).
- **Falso negativo do OpenRouter:** modelo que chama ferramentas mas não lista `tools`. Hoje o operador pode ficar impedido de usá-lo com intenções. Mitigação aceita: o modelo continua usável sem intenções; avaliar um ajuste manual do operador se aparecer na prática (fora do escopo).
- **Remoção atômica:** checar o substituto antes de migrar evita estado parcial, mas a contagem de intenções pode mudar entre a checagem e a migração; o risco é só de avisar em vez de bloquear, coberto pelo `toolsWarning`.
- **Contagem por agente na leitura:** uma consulta a mais por agente na listagem do portal. Fazer em lote (agrupada por `agent_id`) para a lista de agentes.
- **Tela de atualização com dois motivos:** a lógica do dialog de preço fica mais complexa; manter os blocos de preço e de capacidades separados na tela.
