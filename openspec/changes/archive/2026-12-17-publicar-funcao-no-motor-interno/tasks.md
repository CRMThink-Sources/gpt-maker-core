# Tasks

## 1. Contracts

- [x] 1.1 Em `packages/contracts/src/agent-functions-app.ts`, adicionar `unsupported` (`kind: 'TRANSFER'`, `key`) à prévia e à view da configuração; em `agents.ts`, trocar `knowledge_by_function` por `function_transfer` em `UNSUPPORTED_ON_INTERNAL_ENGINE` (e no enum e nos testes e textos i18n)
- [x] 1.2 Rodar `npm run build -w @gptmaker/contracts` e conferir os consumidores (backend e frontend)

## 2. Publicador

- [x] 2.0 `TrainingService` (ramo interno): aceitar treinamento gerado pela função, gravando `managed` e mantendo a recusa de tags/expiração e de tipos que não são texto (D6)
- [x] 2.1 `function-publisher.ts`: trocar `requireGptmakerId` do início por `getById` e decidir o motor por `engineOf` do modelo do agente (D1)
- [x] 2.2 Rodar `applyTransfers` e a limpeza de mídia fora do modo avançado só para agente do GPTMaker; exigir o espelho dentro de `applyTransfers` (D1, D2, D3)
- [x] 2.3 Manter transferências fora do estado publicado e do hash de comparação no agente interno (D5)
- [x] 2.4 Conferir que `applyTrainings`/`applyIntentions` (criar, atualizar, remover, adotar órfão) funcionam com itens locais e que `assertTrainingRoom` conta os treinamentos do agente interno

## 3. Serviço e destinos de transferência

- [x] 3.1 `function-transfer-targets.ts`: não exigir o espelho do destino quando a origem é interna; manter as demais validações (D2)
- [x] 3.2 `agent-function.service.ts`: calcular `unsupported` na prévia e no resultado de `create`/`publish` a partir do `CompiledAgent` e do motor do agente (D4)
- [x] 3.3 Garantir que `retry` e `publish` sobre config já `FAILED` por `AGENT_WITHOUT_GPTMAKER` concluem sem passo manual

## 4. Frontend

- [x] 4.1 `function-preview.tsx` e o estado da publicação: mostrar o aviso com os itens ignorados e o motivo
- [x] 4.2 Tela do agente interno: incluir a transferência entre agentes na indicação do que o motor não cobre
- [x] 4.3 Testes do frontend: aviso aparece só para agente interno e só quando há itens ignorados

## 5. Testes

- [x] 5.1 Trocar o teste `agente de motor interno: a publicação falha com AGENT_WITHOUT_GPTMAKER` em `agent-function-publication.test.ts` por: publicação conclui, treinamentos locais indexáveis, intenções locais criadas, `fake.calls` sem chamada ao GPTMaker
- [x] 5.2 Teste de republicação sem mudança (nada duplica) e de retomada com treinamento órfão no agente interno
- [x] 5.3 Teste de remoção de item gerado preservando o criado à mão
- [x] 5.4 Teste com transferência e com mídia no modo avançado: conclui `IDLE`, `unsupported` preenchido, nenhuma regra criada
- [x] 5.5 Teste de regressão: agente do GPTMaker continua criando transferências e removendo mídia

## 6. Verificação

- [x] 6.1 `npm run format:check && npm run lint && npm run typecheck && npm run depcruise` (sem novo import entre módulos fora do `index.ts`)
- [x] 6.2 `npm test` e `npm run test:integration -w backend` (toca banco e fila)
- [x] 6.3 `npm run build` (mexeu em contracts)
- [x] 6.4 Revisão: `revisor-codigo`, `auditor-multitenant` e `revisor-frontend`
- [x] 6.5 Validar em homologação: criar agente interno por função, conferir treinamentos, intenções e o aviso; repetir o rastreio `cd92e3fc976d50541da878a35e12bb33` como caso de regressão

> Nota (2026-12-17): tarefas 6.5 marcadas a pedido do responsável para o arquivamento; a execução delas não foi verificada nesse momento.
