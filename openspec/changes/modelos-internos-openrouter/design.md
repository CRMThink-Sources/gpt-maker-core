# Design

## Context

O catálogo de modelos é a tabela `ai_model` (`backend/src/shared/database/schema/models.ts`), com custo fixo em créditos por resposta (`credits_per_response`), histórico de custo, no máximo um padrão e acesso por plano (`plan_allowed_model`). O `code` do modelo é o valor enviado ao GPTMaker em `prefferModel` (`agent.service.ts` aplica `model.code` na criação, na edição e na migração). Quem gerencia o catálogo é `ModelCatalogService` (`modules/models`), exposto pelo backoffice em `models-admin.controller.ts` e pela tela `/admin/models`.

Motivação e escopo: ver `proposal.md`. Requisitos: ver `specs/openrouter-models/spec.md`. O design completo e a conversa de origem estão em `docs/superpowers/specs/2026-12-04-modelos-openrouter-design.md`.

## Goals / Non-Goals

**Goals:**
- Reaproveitar `ai_model` e tudo que já gira em torno dele (plano, histórico de custo, padrão, desativar, remover).
- Manter a regra de que nada de modelo interno chega ao GPTMaker nem ao portal enquanto o motor não existir.

**Non-Goals:**
- Chamar o OpenRouter para executar conversa, usar chave de API ou medir uso (projeto do motor).
- Câmbio automático, preço por token no ledger, outros provedores.

## Decisions

### D1. Estender `ai_model` em vez de criar tabela nova
Colunas novas: `provider` (enum `gptmaker`|`openrouter`, padrão `gptmaker`), `openrouter_model_id`, `restrict_to_tenants` (padrão false), `price_prompt_usd` e `price_completion_usd` (numeric, USD **por token**), `context_length`, `price_snapshot_at`. Check: `provider = 'openrouter'` exige `openrouter_model_id` e os dois preços. Índice único parcial em `openrouter_model_id` (não removidos). Para modelo interno, `code` recebe o id do OpenRouter, preservando a unicidade existente. `credits_per_response` continua obrigatório e positivo.
*Alternativa descartada:* tabela `internal_model`. `agent.modelId` e `plan_allowed_model` referenciam `ai_model`; duplicar plano, padrão e remoção ou criar referência polimórfica custa mais e não entrega mais.

### D2. Liberação por portal em tabela própria
`ai_model_tenant_access (model_id, tenant_id, created_at, created_by)` com PK composta e FKs. A flag `restrict_to_tenants` fica no modelo, de modo que desligá-la preserva a lista. Regra de acesso de um tenant a um modelo: `plan_allowed_model` permite **e** (`restrict_to_tenants = false` **ou** tenant na lista). Centralizada em `ModelCatalogService` (extensão de `isAllowedForPlan`/listagem do plano) para não espalhar a regra.

### D3. Guarda contra uso antes do motor
Um único ponto: o catálogo trata `provider = 'openrouter'` como não atribuível. Aplicação:
- Listagens voltadas ao portal (`allowed models` por plano/tenant) filtram `provider = 'gptmaker'`.
- `resolveModel` em `AgentService` e a migração de agentes ao remover um modelo recusam/ignoram modelo interno (erro de domínio em português; a migração nunca escolhe interno como substituto).
- `setDefault` recusa modelo interno.
- Teste de integração garante que `prefferModel` enviado ao GPTMaker nunca é um modelo interno.
O projeto do motor troca essa guarda por uma regra por `engine` do agente.

### D4. Cliente do OpenRouter com cache e resiliência
Novo cliente em `modules/models` (ou submódulo `openrouter/` dentro dele, exposto pelo `index.ts`): `GET https://openrouter.ai/api/v1/models` (público, sem chave), timeout curto, retry e circuit breaker pelo mesmo padrão de `gptmaker.resilience.ts` (cockatiel). Normalização: preços chegam como **texto por token**; convertidos para número, descartando preço ausente, não numérico ou negativo (modelo marcado indisponível). Preço zero (modelo gratuito) é válido para exibição, mas a sugestão mínima é 1 crédito.
Cache no Redis, TTL 5 min, com cópia "obsoleta" mais longa (24 h) servida com indicação quando o OpenRouter falha. Sem cópia alguma, devolve erro de domínio específico que a tela trata sem derrubar o restante.

### D5. Sugestão calculada no servidor, função pura
Função pura `suggestCredits(pricing, settings)` retorna o resultado e os termos da conta. O valor final gravado vem sempre do operador; a função só alimenta a sugestão e a sugestão recalculada do aviso de divergência. O frontend exibe o que o servidor devolve, sem reimplementar a fórmula.

### D6. Parâmetros de preço
Singleton `ai_pricing_setting` (linha única, `updated_by`, `updated_at`) com `credit_value_brl`, `usd_brl`, `margin_pct`, `avg_input_tokens`, `avg_output_tokens`. Sem seed na migration: a linha é criada na primeira leitura (`ON CONFLICT DO NOTHING`) com os valores de partida do schema (R$ 0,0788; câmbio 5,5; margem 100%; 3.000/500 tokens), visíveis e editáveis pelo operador. Câmbio manual de propósito, sem dependência externa. Alteração gera registro de auditoria do backoffice.

### D7. Preço gravado pelo servidor
No `POST /admin/models/internal` o servidor busca o item no catálogo (cache) e grava preço, contexto e `price_snapshot_at`; o corpo só carrega `openrouterModelId`, nome, descrição e créditos (qualquer preço enviado é ignorado). O reajuste de divergência é a ação explícita `POST /admin/models/:id/refresh-price`: relê o catálogo, atualiza a foto de preço e, se o operador informar, o custo em créditos (com `ai_model_cost_history`, sob trava de linha). A lógica fica em `InternalModelService`, que reaproveita o `ai_model` e as regras do `ModelCatalogService`.

### D8. Divergência calculada na leitura
`priceDrift` é derivado na listagem comparando preço gravado × cache atual; nada é persistido. Sem cache disponível, não sinaliza.

### D9. API e contratos
Rotas sob `@AdminAuth` (escrita só `ADMIN`, leitura para qualquer operador): `GET /admin/models/openrouter/catalog`, `POST /admin/models/internal` (cadastro do modelo interno), `POST /admin/models/:id/refresh-price` (reajuste explícito do preço gravado), `GET/PUT /admin/models/:id/tenants`, `GET/PUT /admin/models/pricing-settings`. O `PATCH /admin/models/:id` existente segue editando nome, descrição e custo, inclusive de modelo interno. Rotas literais declaradas antes das `:id`.
*Decisão de implementação:* o cadastro interno tem rota própria em vez de estender o `POST /admin/models`, para não alterar o contrato do cadastro do GPTMaker que o frontend atual já usa; o reajuste de preço também é uma rota própria (ação explícita) em vez de um `PATCH` com flag. Schemas zod e tipos em `@gptmaker/contracts` (rebuild obrigatório). Erros via `DomainError`.

### D10. Frontend
`/admin/models` ganha seletor GPTMaker/Interno, lista pesquisável do catálogo (busca local, o catálogo tem centenas de itens), painel da conta aberta, interruptor de restrição com seletor de tenants, selo "Interno", aviso de divergência e seção de parâmetros de preço. Cliente de API em `lib/`; lógica pura (formatação de preço por milhão, filtro de busca) em `lib/` com teste sem renderizar.

## Risks / Trade-offs

- **Modelo interno vazar para o GPTMaker** → guarda única no catálogo (D3) + teste de integração; revisão obrigatória com `guardiao-billing` e `revisor-codigo`.
- **Preço do OpenRouter mudar sem o operador ver** → aviso na listagem (D8); valor cadastrado nunca muda sozinho.
- **Câmbio desatualizado gera sugestão defasada** → data e autor visíveis; é só sugestão, o valor final é decisão do operador.
- **Catálogo muito grande ou lento** → cache no Redis, busca local no cliente, resposta enxuta (só campos usados).
- **Remoção de modelo com agentes** → modelos internos não têm agentes (D3); a remoção do interno não migra nada.
- **Migration em tabela em uso** → apenas colunas novas com padrão e `NOT NULL` seguro; sem reescrita de dados; auditoria com `guardiao-migracoes`.

## Migration Plan

1. Gerar a migration com `npm run db:generate -w backend` (colunas novas, tabela de acesso, singleton de preços com seed); conferir que só há a migration esperada em `backend/drizzle/`.
2. Deploy no staging (`develop`) e validar: modelos existentes inalterados, cadastro de um modelo interno, restrição por portal, guarda de atribuição.
3. Produção via release. Rollback: redeploy da tag anterior; as colunas novas são aditivas e ignoradas pelo código antigo, então não há reversão de dados.

## Open Questions

- Valores iniciais de câmbio e margem: definidos pelo operador no primeiro uso, sem impacto em specs ou tarefas.
- Se a tabela de configuração do backoffice já existente comporta o singleton de preços ou se vale `ai_pricing_setting` própria: decidido na implementação pelo que já existir; não muda requisitos.
