# CLAUDE.md

## Visão geral

Aplicação multi-tenant (marca GPTThink / ThinkFlow) em que clientes Bitrix24 criam, configuram, treinam e operam agentes de IA do GPTMaker, com cobrança por créditos. Instalação, tokens do Bitrix, sessão do iframe e pagamentos vêm do `crmthink-platform` (SDK `@crmthink-sources/platform-sdk`). A CRMThink opera uma conta partner pós-paga no GPTMaker.

## Stack

- Monorepo npm workspaces (`packages/*`, `backend`, `frontend`), Node >= 24 (`.nvmrc`), TypeScript 6 (strict, `noUncheckedIndexedAccess`), ESM.
- Backend: NestJS 11, Drizzle ORM + PostgreSQL 16, RabbitMQ (`@golevelup/nestjs-rabbitmq`), Redis (ioredis), zod 4 + `nestjs-zod`, pino, prom-client, cockatiel (resiliência). Testes com Vitest + Testcontainers.
- Frontend: Next.js 16 (App Router), React 19, Tailwind 4. Rotas `/app` (embutido no Bitrix) e `/admin` (backoffice).
- `packages/contracts` (`@gptmaker/contracts`): schemas zod e tipos compartilhados backend/frontend.
- Infra: Docker Compose, Caddy, Droplet DigitalOcean, GitHub Actions. Specs com OpenSpec (`openspec/`).

## Comandos (raiz, salvo indicação)

- Instalar: `npm ci` (exige `GITHUB_TOKEN` com `read:packages` por causa do `.npmrc`).
- **Antes de tudo (e após mexer em `packages/contracts`)**: `npm run build -w @gptmaker/contracts` (backend e frontend consomem `dist/`).
- Infra local: `docker compose -f infra/docker-compose.yml up -d` e `cp backend/.env.example backend/.env`.
- Rodar: `npm run dev:api -w backend` (:3001), `npm run dev:worker -w backend`, `npm run dev -w frontend` (:3000).
- Testes unitários: `npm test`. Um arquivo: `npx vitest run --project unit src/modules/billing/ledger.service.test.ts` (em `backend/`) ou `npx vitest run <arquivo>` (em `frontend/` ou `packages/contracts/`). Filtro por nome: `-t "trecho"`.
- Integração (Docker obrigatório): `npm run test:integration -w backend`; um arquivo: `npx vitest run --project integration test/integration/<arquivo>.test.ts` em `backend/`.
- Lint: `npm run lint` · Formatação: `npm run format:check` (corrigir: `npm run format`) · Tipos: `npm run typecheck` · Fronteiras de módulos: `npm run depcruise`.
- Build: `npm run build`.
- Migrations: editar `backend/src/shared/database/schema/` → `npm run db:generate -w backend` → commitar `backend/drizzle/`. A API aplica pendentes no start (`RUN_MIGRATIONS=true`); `npm run db:migrate -w backend` aplica manualmente.
- CLIs: `npm run backoffice:create-operator -w backend -- --email ... --name ...` (exige build prévio, roda `dist/`).

## Arquitetura

- `backend/` = um pacote, dois papéis via `APP_ROLE`: `api` (`main.api.ts`, `api.module.ts`: HTTP + webhooks) e `worker` (`main.worker.ts`, `worker.module.ts`: consumers de fila e jobs).
- `backend/src/modules/<módulo>/`: domínio. Principais: `tenancy` (instalação, sessão do app, guards), `agents`, `agent-functions` (templates/funções do agente publicados no GPTMaker), `training`, `intentions`, `triggers` (webhooks/ações do GPTMaker; `UPSERT_DEAL` confere o funil do negócio vinculado ao diálogo: do funil da ação atualiza, de outro funil cria um novo com o mesmo contato/empresa, reaproveitando o criado nas últimas 24 h, e o negócio resultante vira o alvo dos passos seguintes da intenção por `ActionContext.run`), `channel` (mensagens do canal aberto Bitrix, handoff, fora do horário; mensagens seguidas do cliente no mesmo diálogo são juntadas numa só pelo `InboundBatcher`: o webhook guarda na lista Redis `channel:batch:*` e agenda um aviso em `channel.debounce.<ms>ms` (janela `CHANNEL_DEBOUNCE_MS`, 0 desliga; teto `CHANNEL_DEBOUNCE_MAX_MS`), o aviso volta pela partição do diálogo e o worker publica uma `InboundMessage` com os textos unidos, de modo que gate, motor e débito veem uma mensagem só), `billing` (ledger de créditos, ciclos, alertas), `payments` (outbox + assinaturas com a plataforma), `reconciliation`, `models` (catálogo e custo por modelo; modelos internos via OpenRouter, com liberação por portal; `OpenRouterChatClient` para `chat/completions`; guarda por ambiente `INTERNAL_ENGINE_ENABLED` em `internal-model-guard.ts`: com `false` (produção) modelo `openrouter` não é atribuível a agente nem aparece no portal; com `true` vale para o tenant com plano e liberação, nunca padrão nem substituto; o cadastro grava também a foto das capacidades do OpenRouter (`supports_tools`, `capabilities`, lidas de `supported_parameters`/`architecture` em `openrouter.normalize.ts`; `null` = desconhecido, caso do GPTMaker e dos modelos anteriores, e nunca bloqueia nem avisa); só `supports_tools = false` (`lacksTools`) recusa com `MODEL_LACKS_TOOLS` a troca de modelo de agente com intenção ativa, a remoção de modelo com esse substituto e criar/ativar intenção, e faz `AgentView.toolsWarning` avisar no portal e no backoffice; `detectCapabilitiesDrift` sinaliza divergência com o catálogo, que só o "Atualizar" do operador grava), `engine` (motor de conversa: `ConversationEngines` escolhe pelo `provider` do modelo do agente entre `GptMakerEngine` e `InternalEngine`; agente interno tem `gptmakerAgentId = null`; histórico cifrado `conversation_message` com retenção `ENGINE_HISTORY_RETENTION_DAYS` pelo job `conversation-retention`, enviado ao modelo só a partir de `dialog_state.session_started_at` (marcada no `ONIMBOTV2JOINCHAT` por `channel/dialog-session.ts`; o Bitrix reaproveita o diálogo ao reabrir) e com os resultados das ferramentas bem-sucedidas (papel `TOOL`, truncados, no prompt de sistema); `engine_usage` mede tokens/custo sem alterar o débito fixo; resposta vazia do modelo depois de ferramenta que terminou bem não falha a mensagem: a nova tentativa manda o modelo responder em texto (`empty-reply.ts`) e, persistindo, entrega uma resposta neutra, sem transferir por falha; o `engine` grava sem esperar o rastro de cada resposta de conversa real em `engine_response_trace` (trechos do `knowledge` e chamadas de ferramenta, cifrados e truncados, apagados em cascata com a mensagem) e o nome do contato em `dialog_state.contact_name`; `EngineLimits` no Redis; cada resposta de conversa real grava também as chamadas ao modelo (`engine_response_trace.rounds`: etapa, `finishReason`, tokens, duração, `callIndex`) e, quando a mensagem falha, `engine_failure_trace` (motivo, tentativas, chamadas e ferramentas, sem texto; `markHandedOff` do `DeliveryFailureHandler` marca a transferência; retenção pelo job `conversation-retention`); com `ENGINE_CALL_PAYLOAD_ENABLED=true` (padrão `false`) grava também a request e a response inteiras de cada chamada em `engine_call_payload` (gzip + cifra, retenção própria `ENGINE_CALL_PAYLOAD_RETENTION_DAYS`=7, só leitura no backoffice por `.../chats/:dialogId/messages/:messageId/calls/:i` e `.../failures/:failureId/calls/:i`, auditada com `agent.chats.view`); `shared/http/agent-mirror.ts` trata agente sem espelho), `engine-tools` (`@Global()`, fornece o `ENGINE_TOOLBOX` do `InternalEngine` (`offers` devolve cada ferramenta com o nome que o cliente usa para citá-la nas instruções, e o `InternalEngine` monta no prompt o guia "nome citado → ferramenta", `toolGuideSection`): uma ferramenta por intenção ativa do agente, `BITRIX` via `IntentionRunner.executeBitrix` e `WEBHOOK` via `ApiIntentionCaller` com bloqueio de endereço em `shared/http/blocked-address.ts`, mais `consultar_cliente`/`negocios_do_cliente`/`etapas_do_funil` de `CrmToolsService` e as ferramentas MCP ativas do agente (`mcp_<conexão>_<ferramenta>`, via `McpRuntimeService` do `agent-mcp`; resultado nunca reaproveitado; origem `mcp` em `engine_tool_call`); o `engine` não importa `engine-tools` nem `intentions` por causa do ciclo com `channel`; `IntentionService` e `CrmAccessService` têm ramo local para agente sem `gptmakerAgentId`, sem credencial nem MCP; cada execução grava um registro em `engine_tool_call` pelo `ToolCallRepository`, sem esperar e sem argumentos, retorno nem nome inventado pelo modelo, com retenção `ENGINE_TOOL_CALL_RETENTION_DAYS` pelo job `tool-call-retention`), `knowledge` (base de conhecimento do motor interno: `training_chunk` com pgvector, indexação assíncrona pela fila `knowledge.index` + varredura do worker, busca por similaridade filtrada por tenant/agente/validade, `KnowledgeProvider` do motor; só texto; o Postgres usa a imagem `infra/postgres` com pgvector), `agent-mcp` (conexões MCP do agente: agente com espelho no GPTMaker usa o caminho do GPTMaker; agente interno usa o modo local, em que o ThinkFlow é o cliente MCP via `@modelcontextprotocol/sdk` com a `fetch` protegida de `shared/http/guarded-fetch.ts`, ferramentas novas inativas até o cliente ativar e OAuth conduzido por nós: `agent_mcp_oauth` cifrado, callback público `GET /oauth/mcp/callback`; ver `docs/mcp-motor-interno.md`), `gptmaker` (cliente/resiliência), `bitrix`, `crm-tools` e `semantic` (ferramentas MCP sobre o CRM), `function-review`/`vibecode` (revisão por IA), `agent-test` (chat de teste), `backoffice` (inclui a visão somente leitura do agente de um portal, `AgentAdminService`: `GET /admin/tenants/:id/agents/:agentId` grava a auditoria `agent.view` antes de responder e falha com 503 se não gravar; `.../usage` calcula uso/custo/margem a partir de `engine_usage` + `credit_ledger`; `.../tool-calls` lista as chamadas de ferramenta de `engine_tool_call` (só metadados, sem `agent.view`); o texto das conversas só é exposto pela aba de conversas, que grava `agent.chats.view` antes de responder em lista, mensagens e rastro e falha com 503 se não gravar; a auditoria guarda só ids, nunca nome nem texto), `chats` (conversas do agente de motor interno e rastro de cada resposta, somente leitura: `ChatsService` atende o portal em `app/agents/:agentId/chats` com `AppAuth('manage')` e o backoffice, que audita antes; o rastro vem de `engine_response_trace`, ligado à mensagem do assistente, com trechos de conhecimento usados e chamadas de ferramenta com argumentos e retorno cifrados e truncados, mesma retenção do histórico; o nome do contato fica cifrado em `dialog_state.contact_name`; a lista de mensagens traz `failures`, em que o portal vê só a categoria e a transferência e o backoffice vê o detalhe técnico e as chamadas ao modelo no rastro), `response-analysis` (análise por IA de uma resposta do agente de motor interno, só sugestões: `POST/GET app/agents/:agentId/chats/:dialogId/messages/:messageId/analysis` com `AppAuth('manage')`; lê a evidência por `ChatsService.evidence` (rastro, prompt gravado e conversa), pergunta ao OpenRouter com `RESPONSE_ANALYSIS_MODEL` sem ferramentas e valida o JSON; cobra `RESPONSE_ANALYSIS_CREDITS` do pacote pelo `LedgerService` só depois da saída válida (chave `analysis:<id>`, falha não cobra); resultado cifrado em `response_analysis`, único por resposta e hash da expectativa, reaberto sem IA nem cobrança; limites `RESPONSE_ANALYSIS_TENANT_PER_HOUR`/`_PLATFORM_RPM`), `notifications`.
- `backend/src/shared/`: infra comum (`database` + `schema/`, `messaging` + `topology.ts`, `redis`, `storage`, `platform`, `crypto`, `context`, `http`, `health`, `metrics`, `logging`). Nunca importa de `modules/`.
- `backend/src/cli/`: scripts operacionais. `backend/test/integration/`: testes com Testcontainers.
- `frontend/src/app/{app,admin}`, `components/` (ui compartilhada), `lib/` (clientes de API e helpers; alias `@/*`).
- Fluxo típico (HTTP): controller (`@AppAuth()` / `@AdminAuth`) → DTO via `createZodDto(schema de @gptmaker/contracts)` → Service → Repository (Drizzle) → eventos/filas. Mensagem de entrada: webhook → fila RabbitMQ → consumer no worker → GPTMaker → resposta → débito de créditos (`usage-debit.consumer`).
- Contexto de requisição (`traceId`, `tenantId`, `agentId`, `dialogId`) propaga por `AsyncLocalStorage` (`shared/context`) em HTTP, filas e jobs; use `enrichContext` em vez de passar por parâmetro só para log.

## Convenções

- Idioma: código em inglês/português misto como já existe; **comentários, docs, mensagens de erro e commits em português**. Comentários explicam o porquê e referenciam spec/design (`design D8`, `spec agent-management`).
- Arquivos: `kebab-case` com sufixo de papel (`agent.service.ts`, `agents.controller.ts`, `agent.repository.ts`, `*.consumer.ts`, `*.module.ts`, `*.errors.ts`); testes `*.test.ts` ao lado do código.
- Cada módulo tem `index.ts` como API pública; **outro módulo só importa pelo `index.ts`** (depcruise). Sem ciclos; `src` não importa testes.
- Erros: `DomainError(code, message, status, details)` (`shared/http/api-exception.filter.ts`) vira `{ error: { code, message, details } }`; erros de integração são classes próprias com `kind` (ex.: `BitrixError`, `GptmakerError`). Agente de outro tenant responde 404.
- Validação na borda com zod de `@gptmaker/contracts`; tipos de resposta (`AgentView` etc.) também vêm de lá.
- Prettier: aspas simples, `trailingComma: all`, largura 100, LF, 2 espaços. ESLint: `no-unused-vars` com `_` para ignorados.
- Testes: Vitest, `describe/it`, nomes em português, `it.each` para tabelas; unitários puros (sem Nest/DB) em `src/**`, integração em `test/integration/**`. SWC é necessário nos testes por causa dos decorators.
- Testes do frontend (Vitest + jsdom + Testing Library): `*.test.tsx` (componentes/hooks) ou `*.test.ts` (lógica pura) ao lado do arquivo testado, descrições em português. Testar comportamento visível (o que o usuário vê/faz), não detalhes de implementação; lógica extraída para `lib/` ou helpers é testada sem renderizar. Funcionalidade nova ou bug corrigido no frontend leva teste; pura estilização não precisa.
- Mudanças de funcionalidade seguem o fluxo OpenSpec (`/opsx:propose` → `/opsx:apply` → `/opsx:archive`); specs vivas em `openspec/specs/`, changes arquivadas em `openspec/changes/archive/`.

## Regras importantes

- Não commitar `.env*` (só `*.example`). Segredos de dev em `.env.example` não são de produção.
- **Nunca alterar migrations já geradas** em `backend/drizzle/` (nem `meta/`); crie nova com `db:generate`. O CI falha se o schema mudar sem migration.
- `credit_ledger` é **append-only** (trigger no Postgres bloqueia UPDATE/DELETE/TRUNCATE): correção = lançamento compensatório.
- Colunas sensíveis usam `FieldCipher` (AES-256-GCM, `DATA_ENCRYPTION_KEY`, formato `v1:`); não grave tokens em texto puro nem em logs.
- Todo dado é por tenant: sempre filtrar por `tenantId` da sessão.
- Não editar `dist/`, `.next/`, `next-env.d.ts`, `tsconfig.tsbuildinfo`. Não editar os pacotes de `node_modules`.
- Frontend: `frontend/AGENTS.md` avisa que este Next.js tem breaking changes; consulte `node_modules/next/dist/docs/` antes de escrever código de Next.
- Conta partner do GPTMaker é pós-paga: saldo 0 lá é normal (alerta só por status do workspace).
- Planos ThinkFlow: sem "Standard"; o plano só aparece com `plan_entitlement` cadastrado pelo backoffice → Planos.
- Branches = ambientes: `develop` é o staging (Droplet) e `master` é a produção. Push em `develop` faz deploy automático no staging; `master` faz deploy em produção com aprovação no GitHub Environment `production`. Não force-push nessas branches. Rollback/redeploy: workflow `Deploy` manual com a tag (SHA).
- Branch base de trabalho: `develop`; PRs para `develop`, `master` só por release.
- **Todo commit nasce numa branch específica do que está sendo feito, criada a partir de `develop` atualizada** (`git switch develop && git pull && git switch -c <prefixo>/<descricao-curta>`). Nunca commitar direto em `develop` ou `master`. Nome em `kebab-case` com prefixo do tipo (ex.: `feat/transferir-fora-do-horario`, `fix/...`, `docs/...`, `chore/...`, `refactor/...`). Uma branch por assunto; não misture mudanças sem relação. Depois, PR para `develop`.

## Como verificar antes de dar por pronto

Replica o CI (`.github/workflows/ci.yml`):

1. `npm run build -w @gptmaker/contracts`
2. `npm run format:check && npm run lint && npm run typecheck && npm run depcruise`
3. Se mexeu no schema: `npm run db:generate -w backend` e conferir que `git status backend/drizzle` só tem a migration nova esperada.
4. `npm test` (e `npm run test:integration -w backend` se tocou em banco, fila, canal ou billing).
5. `npm run build` se mexeu em contracts, config de build ou rotas do Next.

## Subagentes (`.claude/agents/`)

- `revisor-codigo`: revisa o diff antes de commitar/PR (só leitura).
- `escritor-testes`: cria/corrige testes no padrão do projeto (só mexe em arquivos de teste).
- `depurador`: acha a causa raiz de erros e falhas de teste e propõe a correção (não aplica).
- `guardiao-migracoes`: audita migrations Drizzle e mudanças de schema antes de commitar (só leitura).
- `especialista-gptmaker-bitrix`: explica o comportamento das integrações GPTMaker/Bitrix/plataforma com base em docs e código (só leitura).
- `autor-funcao-agente`: escreve/revisa o JSON de template de função do agente para o backoffice (usa as skills `gptthink-*`); grava o rascunho fora do repositório e valida com `.claude/skills/gptthink-criar-funcao/scripts/validar.mjs`.
- `guardiao-billing`: audita créditos, ledger, ciclos, débito de uso e pagamentos (idempotência, concorrência, append-only) (só leitura).
- `auditor-multitenant`: audita isolamento por `tenantId`, 404 entre tenants, guards e segredos (`FieldCipher`, logs) (só leitura).
- `especialista-openspec`: confere se proposal/design/specs/`tasks.md` de uma change estão coerentes com o código, se as tarefas `[x]` têm evidência e se está pronta para `/opsx:archive` (só leitura; não executa `/opsx:*`).
- `revisor-frontend`: revisa mudanças em `frontend/` (Next.js 16 conferido em `node_modules/next/dist/docs/`, `/app` × `/admin`, clientes em `lib/`, testes obrigatórios) (só leitura).

Sugestão de uso: após mudança relevante, `revisor-codigo`; se tocou em schema, também `guardiao-migracoes`; se tocou em créditos/billing/pagamentos, `guardiao-billing`; se tocou em controller, repository, guard, webhook, fila ou log, `auditor-multitenant`; se tocou em `frontend/`, `revisor-frontend`; antes de `/opsx:apply` ou `/opsx:archive`, `especialista-openspec`.

## Pontos a confirmar

- Runbook de operação em `docs/runbook.md` (tarefa 16.6); restore e SQL manual ainda a ensaiar no staging.
- `npm run format:check` e `npm run lint` locais falham por ruído fora do código da aplicação (`.claude/worktrees/`, `.agents/skills/`, `.superpowers/`) e por 3 erros `no-unused-vars` em testes (`_omitted`/`_assist`: a regra só ignora `_` em argumentos, não em variáveis) e 1 arquivo mal formatado (`function-review.module.ts`). Confirmar se o CI passa (ele roda em checkout limpo) e se vale ignorar essas pastas no ESLint/Prettier.
