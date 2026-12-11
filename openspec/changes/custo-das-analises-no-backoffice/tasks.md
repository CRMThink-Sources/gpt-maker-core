## 1. Contratos

- [ ] 1.1 `@gptmaker/contracts` (`admin-agent.ts`): `AdminAgentAnalysisTotals`, `AdminAgentAnalysisDay` e `analyses` em `AdminAgentUsage`

## 2. Backend

- [ ] 2.1 `agent-usage.ts`: `buildAnalysisUsage` (dias, totais, custo em reais, margem, custo médio, `withoutCost`) com testes
- [ ] 2.2 `AgentAdminService.usage`: consultas de `response_analysis` (custo, tokens, parciais, cortadas, sem custo) e do razão (`response_analysis`) no mesmo período; bloco zerado quando não mede
- [ ] 2.3 Testes do serviço/controlador: tenant e agente de outro tenant (404), agente do GPTMaker, débito pendente, análise sem custo

## 3. Frontend (backoffice)

- [ ] 3.1 `usage-tab.tsx`: seção "Análises de resposta" com métricas, tabela por dia, aviso de total parcial e de estimativa; teste de componente

## 4. Verificação

- [ ] 4.1 `npm run build -w @gptmaker/contracts`, format:check, lint, typecheck, depcruise e `npm test`; integração (Docker) no CI
- [ ] 4.2 No staging: fazer análises e conferir contagem, créditos, custo e margem contra `response_analysis` e o extrato
- [ ] 4.3 Atualizar `CLAUDE.md` (uso do agente) e arquivar a change
