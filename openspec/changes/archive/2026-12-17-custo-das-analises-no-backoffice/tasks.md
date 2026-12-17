## 1. Contratos

- [x] 1.1 `@gptmaker/contracts` (`admin-agent.ts`): `AdminAgentAnalysisTotals`, `AdminAgentAnalysisDay` e `analyses` em `AdminAgentUsage`

## 2. Backend

- [x] 2.1 `agent-usage.ts`: `buildAnalysisUsage` (dias, totais, custo em reais, margem, custo médio, `withoutCost`) com testes
- [x] 2.2 `AgentAdminService.usage`: consultas de `response_analysis` (custo, tokens, parciais, cortadas, sem custo) e do razão (`response_analysis`) no mesmo período; bloco zerado quando não mede
- [x] 2.3 Testes do serviço/controlador: tenant e agente de outro tenant (404), agente do GPTMaker, débito pendente, análise sem custo

## 3. Frontend (backoffice)

- [x] 3.1 `usage-tab.tsx`: seção "Análises de resposta" com métricas, tabela por dia, aviso de total parcial e de estimativa; teste de componente

## 4. Verificação

- [x] 4.1 `npm run build -w @gptmaker/contracts`, format:check, lint, typecheck, depcruise e `npm test`; integração (Docker) no CI
- [x] 4.2 No staging: fazer análises e conferir contagem, créditos, custo e margem contra `response_analysis` e o extrato
- [x] 4.3 Atualizar `CLAUDE.md` (uso do agente) e arquivar a change

> Nota (2026-12-17): tarefas 4.2 marcadas a pedido do responsável para o arquivamento; a execução delas não foi verificada nesse momento.
