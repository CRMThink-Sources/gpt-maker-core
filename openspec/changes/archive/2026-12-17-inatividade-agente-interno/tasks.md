# Tasks

## 1. Contrato e schema

- [x] 1.1 Criar `InactivityRules` em `packages/contracts` (até 3 degraus; 1–1.440 min estritamente crescentes; mensagem com 1–1.000 caracteres; transferência única e por último), com testes de validação (`it.each` para os casos inválidos da spec)
- [x] 1.2 Expor `inactivityRules` em `AgentView` e no schema de atualização do agente; `npm run build -w @gptmaker/contracts`
- [x] 1.3 Em `shared/database/schema/agents.ts`: `agent.inactivity_rules` (jsonb, nulo), `dialog_state.last_agent_reply_at` (timestamptz, nulo), `dialog_state.inactivity_step` (smallint, not null, padrão 0) e o índice parcial da varredura
- [x] 1.4 Gerar a migration com `npm run db:generate -w backend`, conferir que `git status backend/drizzle` só traz a migration nova e rodar `guardiao-migracoes`

## 2. Configuração no backend

- [x] 2.1 `AgentService`: validar e persistir `inactivityRules` pelo schema do contrato; recusar com `DomainError` quando o modelo do agente usa o motor do GPTMaker; limpar com `null`
- [x] 2.2 Testes do `AgentService` (salvar, remover, prazos inválidos, agente do GPTMaker, agente de outro tenant responde 404)

## 3. Relógio de inatividade

- [x] 3.1 `ReplyPublisher.publish`: depois do envio, upsert de `last_agent_reply_at = now` e `inactivity_step = 0` em `dialog_state` (exceto `billable === false`); teste unitário
- [x] 3.2 `BotEventsService`: ao receber mensagem do cliente, zerar `last_agent_reply_at` e `inactivity_step` antes do `InboundBatcher`; falha ao zerar não pode derrubar o webhook (log e segue); teste
- [x] 3.3 Função pura `dueInactivityStep` em `channel/` (maior degrau vencido com índice acima de `inactivity_step`, teto de 24 h) e testes com `it.each` cobrindo os cenários de contagem da spec

## 4. Varredura e ações

- [x] 4.1 `InactivityRepository`: consulta de candidatos (`human_active = false`, agente interno ativo com regras, portal `ACTIVE`, janela de 24 h, lote de 200), reivindicação do degrau (`UPDATE ... WHERE last_agent_reply_at = :visto AND inactivity_step < :n`) e devolução em falha transitória; sempre filtrando por `tenantId`
- [x] 4.2 `InactivityService`: para cada candidato, aplicar horário de funcionamento (adia), reivindicar, executar a ação e tratar falha transitória × recusa definitiva
- [x] 4.3 Ação de mensagem: enviar com o `botId` do agente (`imbot.v2.Chat.Message.send`), marca Redis `channel:inactivity-sent:...` contra duplicidade e gravar o texto no histórico como `ASSISTANT` (`ConversationHistoryService.appendAssistantNotice`, exportado pelo `EngineModule`); sem débito, sem `EngineLimits`
- [x] 4.4 Ação de transferência: `HumanHandoff.start` e conferir que o diálogo sai das próximas varreduras
- [x] 4.5 `InactivityJob` (`@Cron` a cada minuto, `DistributedLock`, `runWithContext` com `traceId` novo), registrado no módulo do worker; métrica `agent_inactivity_steps_total` e logs só com ids
- [x] 4.6 Registrar job, serviço e repositório como providers do `ChannelModule` (nada novo no `index.ts`: são internos) e rodar `npm run depcruise`

## 5. Testes de integração

- [x] 5.1 Testcontainers: degraus 10 e 30 min medidos a partir da resposta, cada um disparando uma vez
- [x] 5.2 Cliente escreve no meio: contagem zerada, degraus reabertos e nenhum disparo indevido
- [x] 5.3 Humano ativo, agente inativo, diálogo com mais de 24 h e agente do GPTMaker: nada dispara
- [x] 5.4 Fora do horário adia e dispara ao voltar; vários degraus vencidos executam só o maior
- [x] 5.5 Falha transitória no envio retenta sem duplicar a mensagem; recusa definitiva na transferência não repete
- [x] 5.6 Dois workers em paralelo (ou duas execuções concorrentes): um único envio por degrau

## 6. Frontend

- [x] 6.1 Tipos vindos de `@gptmaker/contracts` e envio pelo `PATCH` de agente já existente (`updateBody` da página de configurações); não precisou de cliente novo
- [x] 6.2 Seção "Inatividade" na tela do agente de motor interno (adicionar, editar e remover degraus, erros junto ao degrau, oculta para agente do GPTMaker); consultar `node_modules/next/dist/docs/` antes de escrever código de Next
- [x] 6.3 Testes do componente (Vitest + Testing Library, descrições em português): adicionar/remover degrau, erro de validação e ocultação para agente do GPTMaker
- [x] 6.4 Textos nos catálogos de idioma já usados pelo `/app` (`app-i18n`)

## 7. Verificação e documentação

- [x] 7.1 Atualizar `CLAUDE.md` (módulo `channel`/`engine`) e `docs/runbook.md` com a inatividade e seu job
- [x] 7.2 Rodar `npm run build -w @gptmaker/contracts`, `format:check`, `lint`, `typecheck`, `depcruise`, `npm test` e `npm run test:integration -w backend` (o `format:check`/`lint` locais têm ruído fora da aplicação e foram conferidos só nos arquivos tocados; a integração tem 12 falhas anteriores a esta change em 5 arquivos, idênticas em `develop`)
- [x] 7.3 Revisões: `revisor-codigo`, `guardiao-migracoes`, `auditor-multitenant` e `revisor-frontend`; depois `especialista-openspec` antes de `/opsx:archive`
