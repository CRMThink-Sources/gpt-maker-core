# Tasks

## 1. Contratos

- [x] 1.1 Criar `packages/contracts/src/agent-results.ts` com `HANDOFF_REASONS` (`INTENTION`, `LIMIT`, `INACTIVITY`, `OUT_OF_HOURS`, `CRM_OUTBOUND`, `NO_CREDIT`, `FAILURE`), `handoffReasonSchema`, `resultsQuerySchema` (`days` 7|30|90, padrão 30, aceita string) e `AgentResultsView`; exportar no `index.ts`
- [x] 1.2 Teste dos schemas (padrão 30, `'7'` vira 7, `'15'` recusado, motivo `'OUTRO'` recusado) e `npm run build -w @gptmaker/contracts` sem erro

## 2. Banco

- [x] 2.1 Em `backend/src/shared/database/schema/handoff-events.ts`, criar `handoff_event` (D2): campos, `ref` único e índice `(tenant_id, agent_id, created_at)`; exportar em `schema/index.ts`
- [x] 2.2 `npm run db:generate -w backend` e conferir que `git status backend/drizzle` só tem a migration nova e o `meta` correspondente
- [x] 2.3 Revisão do `guardiao-migracoes` na migration e no schema (OK, sem bloqueio); `npm run typecheck`

## 3. Gravar o evento em todas as transferências

- [x] 3.1 `HandoffEvents` em `channel/handoff-events.ts`: `record` idempotente por `(tenant, diálogo, ref)` (`onConflictDoNothing`), aguardado mas que nunca lança (erro vira log). Testes unitários: grava os campos, mesmo `ref` não duplica, erro do banco não propaga
- [x] 3.2 `HumanHandoff.start` passa a exigir `note` (antes opcional): `reason` e `ref` vêm de `note.reason` e `note.id`; registra o evento só quando a transferência é concluída (inclui recusa definitiva do Bitrix24 e diálogo sem chat da Linha Aberta); `skipped` e falha transitória não registram; falha do `HandoffEvents` não muda o retorno. Atualizar os chamadores de `start` (`inactivity.service`, `inbound.consumer`, `out-of-hours.handler`) e os testes; `bot-events.service` não chama `start` (só `stop`)
- [x] 3.3 `NoCreditHandler` e `DeliveryFailureHandler` registram `NO_CREDIT`/`FAILURE` com `ref` `msg:<messageId>` ao concluir a transferência; `transfer-failed` não registra. Testes
- [x] 3.4 Registrar `HandoffEvents` em `channel.module.ts` (injeção `@Optional()` como `HandoffNotes`); `npm run typecheck && npm run depcruise`; `auditor-multitenant` rodado na T4 (OK)

## 4. Módulo `results`

- [x] 4.1 Testes de integração (`results-http.test.ts`): totais e `withoutHandoff` (diálogo com 2 eventos conta 1), motivos, janela de período, mapa de calor em `America/Sao_Paulo` (02h30 UTC cai na hora 23 do dia anterior), fuso do `business_hours`, agente sem dados (zeros e `trackingSince` nulo), outro tenant 404, `agentId` inválido 404, `days=15` 400, sem permissão 403
- [x] 4.2 `results.repository.ts` (SQL agregado, sem trazer linhas), `results.service.ts` (valida o agente por `tenantId`, 404), `results.controller.ts` (`AppAuth('manage')`), `results.module.ts` e `index.ts`; registrar em `domain.modules.ts`
- [x] 4.3 `npm run typecheck && npm run depcruise && npm run lint`; `auditor-multitenant` rodado na T5 (OK) e revisão de código da tarefa; retenção de `message_log` confirmada: não há job de retenção, os 90 dias estão cobertos (qualquer retenção futura deve manter ≥ 90 dias)

## 5. Aba e página no portal

- [x] 5.1 Cliente `frontend/src/lib/agent-results.ts` (`resultsClient(api, agentId).get(days)`) e lógica `percent` (0 quando o total é 0) e `heatLevel` (0–4), com testes de lógica
- [x] 5.2 Página `frontend/src/app/app/agents/[id]/resultados/page.tsx`: cartões, barras de motivos, mapa de calor em Tailwind, seletor de período com `aria-pressed`, estados carregando/vazio/erro, aviso `trackingSince`; textos `results.json` em pt-BR/en/es registrados em `i18n/config.ts`; testes de componente (quatro números, troca de período, motivos traduzidos, vazio, erro, aviso, ausência de "resolvida")
- [x] 5.3 Aba `resultados` no `layout.tsx` do agente para os dois motores, fora do bloco `engine === 'internal'`
- [x] 5.4 `npm run typecheck && npm run lint && npm run build`; `revisor-frontend` rodado na T6 (2 Important corrigidos: texto acessível do mapa de calor e carregamento/erro na troca de período)

## 6. Documentação e verificação final

- [x] 6.1 Registrar o módulo `results` no `CLAUDE.md` (painel de resultados, `handoff_event` gravado por `HandoffEvents` do `channel`, motivos = `HandoffReason`, consulta agregada na hora)
- [x] 6.2 Replicar o CI na ordem do `CLAUDE.md` (contracts, format/lint/typecheck/depcruise, `npm test`, integração, build). Resultado: tudo verde, exceto `format:check` em `docs/runbook.md` e no `proximos-passos.json` não rastreado (ambos anteriores à branch); nenhuma falha nova
- [ ] 6.3 `especialista-openspec` confere a change; depois `/opsx:archive`
