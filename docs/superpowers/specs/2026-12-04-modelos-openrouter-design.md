# Modelos internos via OpenRouter — design (item 1 de 3)

Data: 2026-12-04 · Status: aguardando aprovação

## Contexto e por quê

A CRMThink quer substituir o GPTMaker por um motor próprio de agentes, principalmente por **custo** e por **controle sobre o comportamento** do agente. O trabalho foi dividido em três projetos, nesta ordem:

1. **Modelos internos via OpenRouter** (este documento): catálogo, preço, sugestão de créditos e liberação por portal.
2. **Motor de execução** (outro design): loop de LLM, memória, base de conhecimento, ferramentas, mídia, transferência, débito de créditos, campo `engine` no agente. Paridade total com o GPTMaker.
3. **Visão do agente no backoffice** (outro design): agente criado, já preenchido, com todas as configurações.

Este item é a base e **não muda nenhum agente existente**.

## Objetivos

- No backoffice → Modelos, cadastrar um modelo como **interno**, escolhendo-o numa lista do OpenRouter que mostra o **preço por token** (entrada e saída).
- Mostrar uma **sugestão de créditos por resposta**, com a conta aberta. Quem cadastra aceita ou ajusta; o valor final é fixo, como hoje.
- Liberar o modelo interno **só para os portais (tenants) indicados**, até o motor se consolidar. Depois, desligar a restrição abre para todos.
- Avisar quando o preço do OpenRouter divergir do que foi cadastrado.

## Não objetivos

- Executar o modelo (chamar o OpenRouter numa conversa): é o item 2. Aqui a chave do OpenRouter nem é usada.
- Cobrar por token. O crédito continua **fixo por resposta** (decisão do dono).
- Abstração para outros provedores além do OpenRouter.
- Qualquer tela do portal do cliente.

## Antiobjetivos

- Um modelo interno ser enviado ao GPTMaker como `prefferModel`. Isso quebraria o agente.
- Um tenant não liberado enxergar ou escolher um modelo restrito.
- O preço de um modelo mudar sozinho sem o operador saber.

## Abordagens consideradas

- **A. Estender `ai_model` (escolhida).** Reaproveita `agent.modelId`, `plan_allowed_model`, histórico de custo, padrão, desativar e remover. Desligar a restrição depois não exige migração.
- **B. Tabela `internal_model` separada.** Duplicaria a lógica de plano, padrão e remoção, ou exigiria referência polimórfica. Custa mais e não entrega mais.
- **C. Abstração de provedores de IA.** Descartada: projeta para um segundo provedor que não está no plano.

## Design

### Dados (migration nova; nunca alterar as existentes)

`ai_model` ganha:

| Coluna | Tipo | Observação |
|---|---|---|
| `provider` | enum `gptmaker` \| `openrouter`, default `gptmaker` | modelos atuais continuam `gptmaker` |
| `openrouter_model_id` | text, nulo | obrigatório se `provider = openrouter` (check) |
| `restrict_to_tenants` | boolean, default false | com `true`, só os tenants da lista acessam |
| `price_prompt_usd`, `price_completion_usd` | numeric, nulos | USD **por token** (o OpenRouter devolve texto), foto do cadastro |
| `context_length` | integer, nulo | informativo |
| `price_snapshot_at` | timestamptz, nulo | quando a foto foi tirada |

Para modelo interno, `code` recebe o próprio id do OpenRouter (ex.: `openai/gpt-4.1-mini`), mantendo a unicidade atual. `credits_per_response` segue obrigatório e positivo.

Tabela nova `ai_model_tenant_access` (`model_id`, `tenant_id`, `created_at`, `created_by`; PK composta). Alterações de acesso e de custo vão para a auditoria do backoffice.

Configuração de preços (singleton, em tabela de configuração existente se houver, senão `ai_pricing_setting`): `credit_value_brl` (padrão **0,0788** = R$ 197 ÷ 2.500, plano mais barato), `usd_brl` (manual), `margin_pct`, `avg_input_tokens` (padrão 3.000), `avg_output_tokens` (padrão 500). Câmbio manual de propósito: evita dependência externa; o valor fica visível e datado.

### Sugestão de créditos

Função pura e testada:

```
custoUsd   = tokensIn * precoIn + tokensOut * precoOut
custoBrl   = custoUsd * usd_brl
sugestao   = max(1, ceil(custoBrl * (1 + margem) / credit_value_brl))
```

O backend devolve a sugestão **com os termos da conta** (para o backoffice mostrar a conta aberta). Exemplo de referência: 3.000 in a US$ 0,40/M + 500 out a US$ 1,60/M, câmbio 5,50, margem 100% → R$ 0,022 → 1 crédito.

### API (todas atrás de `@AdminAuth`)

- `GET /admin/models/openrouter/catalog`: lista do OpenRouter (`GET https://openrouter.ai/api/v1/models`, endpoint público), normalizada, com preço, contexto e sugestão. **Cache no Redis, TTL 5 min**; se o OpenRouter falhar, serve o cache vencido (com indicação) ou erro de domínio claro. Passa pela resiliência já usada nos clientes externos (cockatiel). A falha não derruba o resto da tela de modelos.
- `POST /admin/models` e `PATCH /admin/models/:id`: aceitam os campos novos; a foto do preço é gravada no servidor a partir do catálogo, não vem do cliente.
- `GET/PUT /admin/models/:id/tenants`: lista e substitui os tenants liberados.
- `GET/PUT /admin/models/pricing-settings`.
- A listagem de modelos marca `priceDrift` quando o preço atual do cache difere da foto.
- Schemas zod em `@gptmaker/contracts`.

### Regras de acesso

- Modelo interno exige estar permitido no plano (`plan_allowed_model`) **e**, se `restrict_to_tenants`, o tenant estar na lista. A liberação por portal vale além do plano, não no lugar dele.
- **Decisão minha:** até o item 2 existir, `provider = openrouter` fica **fora** de qualquer listagem do portal e **não pode ser atribuído a agente** (guarda no serviço de agentes e na sincronização com o GPTMaker). O item 2 remove essa guarda. Isso impede a antiobjetivo 1 e permite cadastrar e testar o catálogo em produção sem risco.
- Todo acesso é filtrado por `tenantId` da sessão; agente de outro tenant segue respondendo 404.

### Frontend (`/admin/models`)

- O cadastro ganha a escolha **GPTMaker** ou **Interno (OpenRouter)**. No interno: busca na lista, preço por token (entrada e saída), contexto, sugestão com a conta aberta, campo de créditos pré-preenchido, interruptor "restringir a portais" e seletor de tenants.
- Na listagem, selo "Interno", contagem de portais liberados e aviso de divergência de preço.
- Configuração de preços (valor do crédito, câmbio, margem, tokens médios) numa seção da mesma tela.
- Testes de comportamento visível (Testing Library) e da lógica pura em `lib/`.

### Testes

- Unitários: fórmula de sugestão (tabela com `it.each`, incluindo mínimo 1 e arredondamento), normalização do preço (texto → número, preço zero/ausente), detecção de divergência.
- Integração (Testcontainers): migration aplica; check de `openrouter_model_id`; acesso restrito (tenant liberado vs. não liberado); guarda que barra atribuição a agente.
- Cliente do OpenRouter com falha, timeout e cache vencido.

## Restrições

Migration só por `db:generate`; segredos nada de log; módulos só se falam por `index.ts`; comentários e erros em português; fluxo OpenSpec do projeto para a mudança de funcionalidade.

## Fica para quem implementar

Nome exato das colunas e do enum; se o singleton de preços reutiliza tabela existente; formato da resposta de erro quando o OpenRouter está fora; paginação ou busca local na lista (o catálogo tem centenas de modelos); texto das mensagens.

## Perguntas em aberto para o dono

Nenhuma bloqueante. Valores padrão de câmbio e margem serão definidos pelo operador no primeiro uso.
