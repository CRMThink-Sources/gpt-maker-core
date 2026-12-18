## 1. Dados e configuração

- [x] 1.1 `env.ts`: `RESPONSE_ANALYSIS_MODEL`, `RESPONSE_ANALYSIS_CREDITS` (padrão 5), `RESPONSE_ANALYSIS_TENANT_PER_HOUR`, `RESPONSE_ANALYSIS_PLATFORM_RPM`, com testes de env e `.env.example` (os tetos de entrada são constantes em `analysis-prompt.ts`)
- [x] 1.2 Schema `response_analysis` (D7) e migration (`npm run db:generate -w backend`, conferir só a migration esperada)
- [x] 1.3 `ResponseAnalysisRepository`: gravar com a restrição única, ler por mensagem e expectativa

## 2. Contratos

- [x] 2.1 `@gptmaker/contracts`: categorias, veredito, `ResponseAnalysisView`, pedido (expectativa, idioma) e erros

## 3. Backend

- [x] 3.1 Montagem da entrada (D2) a partir do rastro, do histórico e do vínculo de treinamentos, com tetos e marca de truncamento
- [x] 3.2 Chamada ao OpenRouter sem ferramentas, validação zod da saída e uma nova tentativa (D3)
- [x] 3.3 Crédito: conferir saldo, debitar depois da saída válida, idempotente, alertas (D5); falha não cobra
- [x] 3.4 Idempotência por hash da expectativa e corrida de dois pedidos (D6)
- [x] 3.5 Limites por cliente e globais, disponibilidade (D8) e controller do portal com `AppAuth('manage')` e 404 entre tenants/diálogo de teste/agente do GPTMaker

## 4. Frontend (portal)

- [x] 4.1 Seção "Analisar com IA" na janela do rastro: expectativa, aviso de privacidade e custo, botão, estados de erro
- [x] 4.2 Resultado: veredito, resumo, cartões por achado, avisos de parcial/truncado, reabrir o guardado e nova expectativa
- [x] 4.3 i18n pt-BR, en e es e testes de componente

## 5. Testes e verificação

- [x] 5.1 Unitários: montagem e corte da entrada, validação da saída, categorias, hash da expectativa, cobrança (saldo, falha, idempotência)
- [x] 5.2 Integração (Docker): gravação, restrição única sob concorrência, cascata com a mensagem, débito no razão, isolamento entre tenants
- [x] 5.3 `npm run build -w @gptmaker/contracts`, format:check, lint, typecheck, depcruise e `npm test`
- [x] 5.4 No staging: analisar a conversa em que o CRM não foi chamado e conferir diagnóstico, sugestão, débito e reabertura sem cobrança
- [x] 5.5 Atualizar `CLAUDE.md` e arquivar a change

> Nota (2026-12-17): tarefas 5.4, 5.5 marcadas a pedido do responsável para o arquivamento; a execução delas não foi verificada nesse momento.
