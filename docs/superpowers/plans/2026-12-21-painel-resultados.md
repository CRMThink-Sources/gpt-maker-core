# Painel de Resultados do agente (etapa 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aba "Resultados" no agente com conversas, transferências por motivo, mensagens respondidas e mapa de calor de movimento, em 7, 30 e 90 dias.

**Architecture:** Nova tabela `handoff_event` gravada por um `HandoffEvents` do módulo `channel` em todos os pontos que transferem para humano. Novo módulo `results` agrega `handoff_event` + `message_log` em SQL na hora da consulta (rota `GET app/agents/:agentId/resultados`). O portal mostra o painel clássico (mockup A).

**Tech Stack:** NestJS 11, Drizzle + PostgreSQL, zod (`@gptmaker/contracts`), Next.js 16 (App Router), Tailwind 4, Vitest (+ Testcontainers).

**Spec:** `docs/superpowers/specs/2026-12-21-painel-resultados-design.md`

## Global Constraints

- Branch nova a partir de `develop` atualizada: `git switch develop && git pull && git switch -c feat/painel-de-resultados`. Nunca commitar em `develop`/`master`.
- Comentários, mensagens de erro, textos e commits em **português**. Commits terminam com `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Nunca editar migrations já geradas; a nova vem de `npm run db:generate -w backend`.
- Todo dado filtrado por `tenantId` da sessão; agente de outro tenant responde 404.
- Outro módulo só importa por `index.ts` (depcruise). `shared/` nunca importa de `modules/`.
- Após mexer em `packages/contracts`: `npm run build -w @gptmaker/contracts`.
- Períodos aceitos: `7`, `30`, `90` dias. Texto da tela diz **"sem transferência"**, nunca "resolvida".
- Sem texto de conversa nem dado pessoal em `handoff_event`.
- Tela em pt-BR, en e es (arquivos de `frontend/src/i18n/messages/<idioma>/`).

## Review Focus

- Diálogo transferido duas vezes no período: conta como **uma** transferida, mas dois eventos nos motivos.
- Retentativa da mesma transferência (mesmo `note.id`): grava **um** evento só.
- Gravar o evento falha (banco): a transferência segue e só há log.
- Agente sem conversas no período: tudo zero, mapa de calor vazio, sem divisão por zero.
- Mensagem às 23h30 no fuso do agente (e não UTC) cai na hora e no dia da semana certos.
- Agente de outro tenant, id que não é UUID e `days` inválido: 404 / 400, sem 500.

## Mudanças em relação ao design aprovado

O design listava motivos próprios (`CUSTOMER_REQUEST`…). O código já tem `HandoffReason` (`INTENTION`, `LIMIT`, `INACTIVITY`, `OUT_OF_HOURS`, `CRM_OUTBOUND`, `NO_CREDIT`, `FAILURE`) em `channel/handoff-note.types.ts`: o painel **reaproveita esses valores**, com rótulos em português na tela. Além disso, `NoCreditHandler` e `DeliveryFailureHandler` transferem sem passar por `HumanHandoff.start`; por isso a gravação fica num `HandoffEvents` chamado também por eles. Idempotência por `ref` (= `note.id`).

## Estrutura de arquivos

- `packages/contracts/src/agent-results.ts` (+ teste): schemas e tipos da rota.
- `backend/src/shared/database/schema/handoff-events.ts`: tabela `handoff_event`; export em `schema/index.ts`.
- `backend/drizzle/<nova>.sql`: gerada.
- `backend/src/modules/channel/handoff-events.ts` (+ teste): gravação idempotente e tolerante a falha.
- `backend/src/modules/results/`: `results.repository.ts`, `results.service.ts`, `results.controller.ts`, `results.module.ts`, `index.ts` (+ testes).
- `frontend/src/lib/agent-results.ts`, `frontend/src/app/app/agents/[id]/resultados/page.tsx` (+ testes), `i18n/messages/*/results.json`.

---

### Task 1: Change OpenSpec

**Files:** Create: `openspec/changes/painel-resultados-do-agente/` (via fluxo do projeto)

- [ ] **Step 1:** Rodar `/opsx:propose painel-resultados-do-agente` usando o design como entrada. A spec nova é `agent-results-panel` com os requisitos: aba por agente nos dois motores, quatro números, motivos, mapa de calor, filtro de período, "sem transferência" no lugar de "resolvida", evento de transferência idempotente e tolerante a falha.
- [ ] **Step 2:** Conferir que o `tasks.md` gerado cobre as Tasks 2 a 7 deste plano.
- [ ] **Step 3:** Commit `docs(openspec): propõe o painel de resultados do agente`.

### Task 2: Contratos

**Files:** Create: `packages/contracts/src/agent-results.ts`, `packages/contracts/src/agent-results.test.ts`; Modify: `packages/contracts/src/index.ts`

**Interfaces — Produces:**
- `HANDOFF_REASONS: readonly ['INTENTION','LIMIT','INACTIVITY','OUT_OF_HOURS','CRM_OUTBOUND','NO_CREDIT','FAILURE']`, `type HandoffReasonCode`, `handoffReasonSchema`.
- `resultsQuerySchema` (`{ days: 7|30|90 }`, `days` chega como string na query e vira número; padrão 30).
- `type AgentResultsView = { days: 7|30|90; conversations: number; withoutHandoff: number; handedOff: number; repliedMessages: number; handoffsByReason: { reason: HandoffReasonCode; count: number }[]; heatmap: number[][] /* 7 linhas (0=domingo) × 24 colunas */; timezone: string; trackingSince: string | null /* ISO do 1º handoff_event do agente */ }`.

- [ ] **Step 1: Testes** em `agent-results.test.ts`: `resultsQuerySchema.parse({})` → `days: 30`; `parse({days:'7'})` → `7`; `safeParse({days:'15'}).success === false`; `handoffReasonSchema` rejeita `'OUTRO'`.
- [ ] **Step 2:** `npm test -- agent-results` em `packages/contracts` → FAIL (módulo inexistente).
- [ ] **Step 3:** Implementar os schemas em `agent-results.ts` (zod 4, `z.coerce`/`z.union` de literais para `days`) e exportar em `index.ts`.
- [ ] **Step 4:** Mesmo comando → PASS; `npm run build -w @gptmaker/contracts` sem erro.
- [ ] **Step 5:** Commit `feat(contracts): tipos do painel de resultados do agente`.

### Task 3: Tabela `handoff_event` e migration

**Files:** Create: `backend/src/shared/database/schema/handoff-events.ts`; Modify: `backend/src/shared/database/schema/index.ts`; Generate: `backend/drizzle/*`

**Interfaces — Produces:** `handoffEvent` (Drizzle) com colunas `id uuid pk`, `tenantId`, `agentId` (FKs), `dialogId text`, `reason text $type<HandoffReasonCode>`, `ref text` (id da transferência, `note.id`), `createdAt`. Índices: `handoff_event_agent_idx (tenant_id, agent_id, created_at)` e único `handoff_event_ref_uq (tenant_id, dialog_id, ref)`. Comentário no arquivo cita spec `agent-results-panel`.

- [ ] **Step 1:** Criar a tabela seguindo `schema/knowledge-gaps.ts` (helpers `createdAt`, `uuid`) e exportar em `index.ts`.
- [ ] **Step 2:** `npm run db:generate -w backend`; `git status backend/drizzle` mostra **só** a migration nova e o `meta` correspondente.
- [ ] **Step 3:** Rodar o subagente `guardiao-migracoes` sobre a migration; corrigir apontamentos.
- [ ] **Step 4:** `npm run typecheck`. Commit `feat(db): tabela handoff_event`.

### Task 4: Gravar o evento em todos os pontos de transferência

**Files:** Create: `backend/src/modules/channel/handoff-events.ts`, `handoff-events.test.ts`; Modify: `channel.module.ts`, `human-handoff.ts`, `no-credit.handler.ts`, `delivery-failure.handler.ts` e os testes existentes desses três; callers de `HumanHandoff.start` (`inactivity.service.ts`, `inbound.consumer.ts` ×3, `out-of-hours.handler.ts`) já passam `note`.

**Interfaces — Produces:** `@Injectable() class HandoffEvents { record(input: { tenantId: string; agentId: string; dialogId: string; reason: HandoffReason; ref: string }): Promise<void> }` — `INSERT … ON CONFLICT (tenant_id, dialog_id, ref) DO NOTHING`; nunca lança (captura, `logger.warn` com `error.name`, sem texto).
`HumanHandoff.start` passa a exigir `note: HandoffNoteRequest` (hoje opcional); grava `record({ …, reason: note.reason, ref: note.id })` **no fim**, só quando o resultado é `'started'`.

- [ ] **Step 1: Testes** (`handoff-events.test.ts`, unitário com db falso): `record` grava com os campos; segunda chamada com o mesmo `ref` não duplica (verifica `onConflictDoNothing`); erro do banco não propaga (`await expect(record(...)).resolves.toBeUndefined()`).
- [ ] **Step 2:** Em `human-handoff` testes: `start` com `note` registra o evento uma vez com `reason` e `ref` da nota; `start` que devolve `'skipped'` não registra; `HandoffEvents.record` rejeitando não muda o retorno `'started'`.
- [ ] **Step 3:** Testes de `NoCreditHandler` e `DeliveryFailureHandler`: transferência concluída registra `reason: 'NO_CREDIT'` / `'FAILURE'` com `ref: msg:<messageId>` (mesmo id usado em `noteFor`); transferência que falha (`transfer-failed`) não registra.
- [ ] **Step 4:** `npx vitest run --project unit src/modules/channel` em `backend/` → FAIL.
- [ ] **Step 5:** Implementar `HandoffEvents`, registrá-lo em `channel.module.ts`, injetá-lo em `HumanHandoff` (via construtor, `@Optional()` como `HandoffNotes` para não quebrar construções existentes) e nos dois handlers; ajustar o tipo de `note` para obrigatório e corrigir os testes que chamavam `start` sem nota.
- [ ] **Step 6:** Mesmo comando → PASS; `npm run typecheck && npm run depcruise`.
- [ ] **Step 7:** Rodar `guardiao-billing` não é necessário (sem créditos); rodar `auditor-multitenant`. Commit `feat(channel): registra cada transferência para humano em handoff_event`.

### Task 5: Módulo `results` (consulta e rota)

**Files:** Create: `backend/src/modules/results/{results.repository,results.service,results.controller,results.module}.ts`, `index.ts`, `results.service.test.ts`, `backend/test/integration/results-http.test.ts`; Modify: `backend/src/modules/domain.modules.ts`

**Interfaces — Consumes:** `AgentResultsView`, `resultsQuerySchema` (Task 2), `handoffEvent` (Task 3), `messageLog`, `agent`.
**Produces:** `ResultsService.get(tenantId: string, agentId: string, days: 7|30|90, now?: Date): Promise<AgentResultsView>`; `ResultsController` em `app/agents/:agentId/resultados` com `@AppAuth('manage')`, `ParseUUIDPipe` com 404 (padrão de `KnowledgeGapsController`), query via `createZodDto(resultsQuerySchema)`.

Definições das consultas (todas por `tenant_id` e `agent_id`, janela `created_at >= now - days`):
- `conversations` = dialogs distintos de `message_log` com `direction = 'IN'` **união** dialogs distintos de `handoff_event`.
- `handedOff` = dialogs distintos de `handoff_event`; `withoutHandoff = conversations - handedOff` (≥ 0).
- `repliedMessages` = linhas de `message_log` com `direction = 'OUT'` e `status = 'RESPONDED'`.
- `handoffsByReason` = `count(*)` por `reason` (todos os eventos), só motivos com contagem > 0, ordenado por contagem decrescente.
- `heatmap[dow][hour]` = linhas `IN` por `extract(dow …)` e `extract(hour …)` de `created_at AT TIME ZONE tz`; `tz` = `agent.business_hours->>'timezone'` se válido (`isValidTimezone` de contracts), senão `America/Sao_Paulo`; sempre 7×24 preenchido com zeros.
- `trackingSince` = `min(created_at)` de `handoff_event` do agente (nulo se nenhum).

- [ ] **Step 1: Testes de integração** (`results-http.test.ts`, padrão de `knowledge-gaps-http.test.ts`): semeia `message_log`/`handoff_event` e verifica: totais e `withoutHandoff` (diálogo com 2 eventos conta 1); motivos somam todos os eventos; filtro de janela (evento de 40 dias fora de `days=30`); heatmap de mensagem às 23h30 de São Paulo (02h30 UTC do dia seguinte) cai na hora 23 do dia certo; fuso do `business_hours` do agente prevalece; agente sem dados → zeros e `trackingSince: null`; agente de outro tenant → 404; `agentId` não UUID → 404; `days=15` → 400; sem permissão `manage` → 403.
- [ ] **Step 2:** `npm run test:integration -w backend -- results-http` (Docker ligado) → FAIL.
- [ ] **Step 3:** Implementar repositório (SQL agregado com `sql` do Drizzle, sem trazer linhas), serviço (valida o agente por `tenantId` e lança 404 como os outros módulos) e controller; registrar `ResultsModule` em `domain.modules.ts` (importa `TenancyModule`).
- [ ] **Step 4:** Mesmo comando → PASS. `npm run typecheck && npm run depcruise && npm run lint`.
- [ ] **Step 5:** Rodar `auditor-multitenant` e `revisor-codigo`. Commit `feat(results): rota de resultados do agente`.

### Task 6: Aba e página no portal

**Files:** Create: `frontend/src/lib/agent-results.ts`, `frontend/src/lib/agent-results-logic.ts` (+ `.test.ts`), `frontend/src/app/app/agents/[id]/resultados/page.tsx`, `resultados.test.tsx`, `frontend/src/i18n/messages/{pt-BR,en,es}/results.json`; Modify: `frontend/src/i18n/config.ts`, `frontend/src/app/app/agents/[id]/layout.tsx`

**Interfaces — Consumes:** `AgentResultsView` (Task 2). **Produces:** `resultsClient(api, agentId).get(days): Promise<AgentResultsView>` (padrão de `gapsClient`); `percent(part: number, total: number): number` (0 quando `total === 0`, arredondado); `heatLevel(count: number, max: number): 0|1|2|3|4`.

**Antes de escrever código de Next:** consultar `node_modules/next/dist/docs/` (regra do `frontend/AGENTS.md`).

- [ ] **Step 1: Testes de lógica** (`agent-results-logic.test.ts`): `percent(96,128)` → `75`; `percent(0,0)` → `0`; `heatLevel(0,10)` → `0`; `heatLevel(10,10)` → `4`; `heatLevel(3,0)` → `0`.
- [ ] **Step 2: Testes de componente** (`resultados.test.tsx`, API simulada): mostra os quatro números com "Sem transferência" e a %; troca para 7 dias refaz a chamada com `days=7`; motivos listados com rótulos traduzidos e em ordem; estado vazio "ainda sem conversas no período" quando `conversations === 0`; erro de carga mostra mensagem; aviso "motivos contados desde <data>" quando `trackingSince` existe; o texto "resolvida" não aparece em lugar nenhum.
- [ ] **Step 3:** `npx vitest run src/lib/agent-results-logic.test.ts "src/app/app/agents/[id]/resultados"` em `frontend/` → FAIL.
- [ ] **Step 4:** Implementar cliente, lógica e página (cartões, barras de motivos e mapa de calor em Tailwind, sem biblioteca nova; seletor de período como grupo de botões com `aria-pressed`); criar `results.json` nos três idiomas e registrá-los em `i18n/config.ts`; adicionar a aba `resultados` ao `layout.tsx` **para os dois motores**, fora do bloco `engine === 'internal'`.
- [ ] **Step 5:** Mesmo comando → PASS; `npm run typecheck && npm run lint && npm run build` na raiz.
- [ ] **Step 6:** Rodar `revisor-frontend`. Commit `feat(frontend): aba Resultados do agente`.

### Task 7: Documentação e verificação final

**Files:** Modify: `CLAUDE.md` (módulo `results` e `handoff_event`), `.gitignore` (acrescentar `.superpowers/`)

- [ ] **Step 1:** Registrar no `CLAUDE.md`, na lista de módulos, `results` (painel de resultados, `handoff_event` gravado por `HandoffEvents` do `channel`, motivos = `HandoffReason`, consulta agregada na hora).
- [ ] **Step 2:** Replicar o CI na ordem do `CLAUDE.md`: `npm run build -w @gptmaker/contracts`; `npm run format:check && npm run lint && npm run typecheck && npm run depcruise`; `npm test`; `npm run test:integration -w backend`; `npm run build`. Anotar qualquer falha que já existia antes (memória: 12 testes de integração da develop aguardam correção) separando do que é novo.
- [ ] **Step 3:** `/opsx:apply` marca as tasks; `especialista-openspec` confere a change; depois `/opsx:archive`.
- [ ] **Step 4:** Commit `docs: registra o módulo results no CLAUDE.md`; abrir PR para `develop`.
