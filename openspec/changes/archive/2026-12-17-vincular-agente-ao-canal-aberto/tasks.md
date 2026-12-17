# Tasks

## 1. Validar a viabilidade no Bitrix (bloqueante)

- [x] 1.1 Em portal de staging, com o token do app, chamar `imopenlines.config.list.get` (com `select` de `ID, LINE_NAME, ACTIVE, WELCOME_BOT_ENABLE, WELCOME_BOT_ID`) e `imopenlines.config.get` e registrar o formato real da resposta; verificação: respostas anotadas em `design.md` (seção Riscos) e usadas como fixtures dos testes.
- [x] 1.2 Chamar `imopenlines.config.update` com `{ WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID, WELCOME_BOT_JOIN: 'always', WELCOME_BOT_LEFT: 'queue' }` num canal de teste e conferir no painel do Bitrix que o agente aparece em **Chatbot** e que fila/horário/CRM não mudaram; verificação: resultado registrado. Se o Bitrix ignorar os campos ou recusar, parar e rever o design (fallback: passo a passo guiado, D3/Riscos).
- [x] 1.3 Anotar quais usuários conseguem editar canais com o token do app (administrador × comum) e os códigos de erro de recusa; verificação: lista de erros mapeáveis no design.

## 2. Contracts

- [x] 2.1 Em `packages/contracts`, criar schemas zod e tipos de canal: `ChannelOption` (id, nome, ativo, `currentBot: none | this | otherAgent | external`), `AgentChannelState` (`attending | none | unavailable` + canais), `AgentChannelStatusMap`, corpo de ligar (`replace`); verificação: teste unitário dos schemas e `npm run build -w @gptmaker/contracts`.

## 3. Backend: serviço de ativação de canal

- [x] 3.1 Criar `ChannelActivationService` em `modules/channel` com leitura de canais (`list.get`/`get`), derivação do estado por agente via `agent_bot` e do `currentBot` por canal; filtrando sempre por `tenantId`; verificação: testes unitários com `BitrixClient` falso cobrindo atendendo, sem canal, outro agente, bot externo, canal inativo e portal sem canais.
- [x] 3.2 Implementar ligar (`config.update` só com campos do bot, `replace` obrigatório quando há outro bot, recusa de agente inativo/removido, releitura para confirmar) e desligar (só onde o agente é o bot); verificação: testes unitários dos payloads exatos enviados ao Bitrix, do 409 `CHANNEL_HAS_OTHER_BOT` e da releitura que não confirma.
- [x] 3.3 Mapear `BitrixError` (`insufficient_scope`, `CONFIG_WRONG_USER_PERMISSION`, indisponibilidade, canal inexistente) para `DomainError` `CHANNEL_*` com mensagens em português simples e `details.manualPath`; tratar agente sem `agent_bot` (sincronizar e `CHANNEL_BOT_NOT_READY`); verificação: testes unitários de cada mapeamento sem vazar código técnico.
- [x] 3.4 Cache curto por tenant da listagem de canais (≈30 s), invalidado ao ligar/desligar; verificação: teste de que duas leituras seguidas fazem uma chamada ao Bitrix e que ligar invalida.
- [x] 3.5 Expor `ChannelActivationController` com os endpoints do design D5 (`@AppAuth()`; ligar/desligar `@AppAuth('manage')`), DTOs de `@gptmaker/contracts`, exportar pelo `index.ts` do módulo e registrar no `ChannelModule`/`api.module`; verificação: teste de integração em `test/integration/` (404 entre tenants, 403 sem `manage`, fluxo ligar→estado→desligar com Bitrix simulado) e `npm run depcruise`.

## 4. Frontend: card "Canal de atendimento"

- [x] 4.1 Criar cliente em `lib/` e hook de estado/listagem do canal (carregando, erro com "Tentar de novo", atualização após ligar/desligar); verificação: testes `*.test.ts(x)` do hook com API simulada.
- [x] 4.2 Criar a faixa "Canal de atendimento" no layout do agente (`app/app/agents/[id]/channel-bar.tsx`, visível em todas as abas, em vez de um card só em Configurações) com selo de estado (atendendo / sem canal / indisponível), ação principal "Colocar para atender" e "Desligar"; sem permissão `manage` esconde os botões e mostra o motivo; verificação: testes de componente por estado e por permissão.
- [x] 4.3 Criar o diálogo em duas etapas (escolher canal → confirmar com resumo do efeito e aviso de substituição), canal inativo desabilitado, estado vazio com passo a passo para criar canal e "Atualizar lista", foco gerenciado e `aria-live` no resultado; verificação: testes de componente cobrindo escolha, substituição, vazio, erro de permissão (com passo manual) e navegação por teclado.
- [x] 4.3a Confirmação de desligar com explicação do efeito; verificação: teste de que cancelar não chama a API.
- [x] 4.4 Textos em `agentChannel.json` nos três idiomas (`pt-BR`, `en`, `es`), com linguagem do cliente (sem "bot/webhook" como rótulo principal); verificação: teste de paridade de chaves entre idiomas existente no projeto passando.

## 5. Frontend: descoberta e fluxo de criação

- [x] 5.1 Selo "Atendendo / Sem canal" na lista de agentes usando `GET /app/agents/channel-status` (uma consulta para todos), sem travar a lista se falhar; verificação: teste de componente da lista com sucesso, sem canal e falha.
- [x] 5.2 Descoberta logo após criar o agente: a criação já leva ao agente (`?created=1`), onde a faixa "Sem canal" oferece "Colocar para atender" (agora) ou pode ser ignorada (depois), sem alterar o wizard; verificação: testes da faixa para os dois caminhos.

## 6. Documentação

- [x] 6.1 Atualizar `help-skill/content/guia.md`, `help.json` (3 idiomas) e a ajuda do app (`help.json`) para descrever o caminho dentro do app, mantendo o caminho manual como alternativa (o tutorial da landing, público e pré-instalação, continua com o passo manual); verificação: testes de `help-skill` e paridade de idiomas passando.

## 7. Verificação final

- [x] 7.1 Rodar `npm run build -w @gptmaker/contracts`, `npm run format:check && npm run lint && npm run typecheck && npm run depcruise`, `npm test` e `npm run test:integration -w backend`; verificação: tudo verde.
- [x] 7.2 Validar o fluxo ponta a ponta em staging com portal real (criar agente → colocar para atender → mensagem real no canal → desligar → substituição de outro bot); verificação: roteiro executado e anotado na change antes do `/opsx:archive`.

> Nota (2026-12-17): tarefas 1.3, 7.2 marcadas a pedido do responsável para o arquivamento; a execução delas não foi verificada nesse momento.
