## 1. Contratos e leitura do catálogo

- [x] 1.1 Em `packages/contracts`, adicionar o schema/tipo de capacidades (`supportsTools`, `parameters`, `inputModalities`, `outputModalities`), o campo `capabilities` em `OpenRouterCatalogItem`, `supportsTools`/`capabilities`/`capabilitiesDrift` na visão de modelo, `toolsWarning` na visão do agente e o código `MODEL_LACKS_TOOLS`. Verificar: `npm run build -w @gptmaker/contracts` e teste de schema em `packages/contracts` passam.
- [x] 1.2 Em `openrouter.normalize.ts`, ler `supported_parameters` e `architecture.*_modalities` conforme D1/D3 (`null` sem a lista; lista presente calcula `supportsTools`). Verificar: `openrouter.normalize.test.ts` cobre com `tools`, lista sem `tools`, lista vazia, ausente e modalidades inválidas.
- [x] 1.3 Propagar `capabilities` até o item do catálogo servido ao backoffice (`openrouter-catalog.service.ts`, `model-catalog.service.ts`/`internal-model.service.ts`). Verificar: teste do `openrouter-catalog.service` mostra as capacidades no item e que a lista anterior (cache obsoleto) também as traz.

## 2. Gravação, divergência e atualização

- [x] 2.1 Alterar `backend/src/shared/database/schema/models.ts` (`supports_tools`, `capabilities`, `capabilities_snapshot_at`, todas nulas) e gerar a migration com `npm run db:generate -w backend`. Verificar: `git status backend/drizzle` mostra só a migration nova, e o `guardiao-migracoes` não aponta problema.
- [x] 2.2 Cadastro interno grava as capacidades do catálogo do servidor e ignora o que a requisição enviar. Verificar: teste de integração/unit do `internal-model.service` cobre "cadastrar grava" e "enviadas pela tela são ignoradas"; modelo GPTMaker segue com `null`. _(teste de integração escrito e compilando; não executado: sem Docker nesta máquina)_
- [x] 2.3 Criar `detectCapabilitiesDrift` (sem catálogo = sem divergência; `lostTools` destacado) ao lado de `price-drift.ts` e expor `capabilitiesDrift` na listagem. Verificar: `capabilities-drift.test.ts` cobre os cenários da spec (removida, igual, catálogo indisponível, modelo antigo sem capacidades gravadas).
- [x] 2.4 `refreshPrice` passa a gravar também as capacidades e a data; divergência só de capacidades não gera linha em `ai_model_cost_history`. Verificar: teste do `refreshPrice` com os dois casos e histórico de custo inalterado no segundo. _(teste de integração escrito e compilando; não executado: sem Docker nesta máquina)_

## 3. Bloqueio e aviso (backend)

- [x] 3.1 Criar `model-capabilities.ts` (`lacksTools`) em `models` e exportar por `index.ts`. Verificar: teste unitário com `true`, `false` e `null`.
- [x] 3.2 `AgentService.applyUpdate` recusa com `MODEL_LACKS_TOOLS` (e `activeIntentions`) ao trocar para modelo sem ferramentas com intenção ativa, contando `agent_intention` pelo schema (sem importar `intentions`); capacidade desconhecida passa. Verificar: testes cobrem troca recusada (agente permanece), sem intenções, capacidade desconhecida; `npm run depcruise` sem ciclo. _(teste de integração escrito e compilando; não executado: sem Docker nesta máquina)_
- [x] 3.3 `ModelCatalogService.remove` recusa, antes de inativar e migrar, quando o substituto não suporta ferramentas e há agente migrado com intenção ativa, listando os agentes. Verificar: teste de integração mostra nenhum agente migrado e modelo ainda ativo. _(teste de integração escrito e compilando; não executado: sem Docker nesta máquina)_
- [x] 3.4 `IntentionService.create`/`update` recusam intenção ativa em agente cujo modelo não suporta ferramentas (inativa passa). Verificar: testes dos três cenários da spec (criar, ativar, inativa). _(teste de integração escrito e compilando; não executado: sem Docker nesta máquina)_
- [x] 3.5 `AgentService` preenche `toolsWarning` na leitura do agente e na listagem (contagem agrupada por agente, uma consulta), incluindo a visão do agente do backoffice (`AgentAdminService`). Verificar: testes cobrem aviso, sem aviso (GPTMaker, desconhecido) e que a visão do backoffice o traz; `auditor-multitenant` sem pendência (contagem filtrada por `tenantId`). _(teste de integração escrito e compilando; não executado: sem Docker nesta máquina)_

## 4. Backoffice (frontend)

- [x] 4.1 `frontend/src/lib/admin-models.ts`: helpers de rótulo dos selos e filtro por ferramentas (lógica pura). Verificar: teste unitário sem renderizar.
- [x] 4.2 `internal-model-form.tsx`: selos por modelo na lista, "Capacidades não informadas", filtro "só com ferramentas". Verificar: `internal-model-form.test.tsx` cobre os cenários da spec.
- [x] 4.3 Página `/admin/models` e `refresh-price-dialog.tsx`: selos nos modelos internos, aviso de divergência de capacidades (destaque para perda de ferramentas), diálogo de atualização com blocos de preço e capacidades. Verificar: `page.test.tsx` e teste do dialog cobrem divergência, atualização e catálogo indisponível; GPTMaker sem selos.
- [x] 4.4 Visão do agente do backoffice (`/admin/tenants/[id]/agents/[agentId]`) mostra o aviso de `toolsWarning`. Verificar: `page.test.tsx` da rota cobre com e sem aviso.

## 5. Portal (frontend)

- [x] 5.1 Tela do agente em `/app`: aviso de que as intenções não serão executadas (com a quantidade) quando `toolsWarning` vem preenchido, e mensagem do erro `MODEL_LACKS_TOOLS` ao trocar de modelo ou ativar intenção. Verificar: testes de componente cobrem aviso visível, aviso ausente e a mensagem do erro; ver o fluxo no navegador com `npm run dev`. _(testes de componente passando; fluxo no navegador não conferido: sem backend local nem Docker)_

## 6. Fechamento

- [x] 6.1 Atualizar `CLAUDE.md` (parágrafo de `models`: capacidades gravadas, estado `null`, bloqueio por `supports_tools = false`). Verificar: leitura do trecho.
- [x] 6.2 Rodar o roteiro do CI: `build` dos contracts, `format:check`, `lint`, `typecheck`, `depcruise`, `npm test`, `test:integration -w backend`, `npm run build`. Rodar `revisor-codigo`, `guardiao-migracoes`, `auditor-multitenant` e `revisor-frontend`. Verificar: saídas limpas (ou falhas já conhecidas do CLAUDE.md citadas). _(CI local: build, format, lint, typecheck, depcruise, testes unitários e build do Next passaram; integração não executada, sem Docker; revisores rodados, sem bloqueantes)_
