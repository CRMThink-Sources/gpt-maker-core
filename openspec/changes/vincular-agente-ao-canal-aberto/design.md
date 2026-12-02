# Design

## Context

- Cada agente já tem um bot `imbot.v2` de Linha Aberta registrado pelo `ChatbotService`/`ChatbotSync` (`modules/channel`), com o `botId` em `agent_bot`. O bot existe, mas só atende num canal quando o canal o escolhe como **bot de boas-vindas** (`WELCOME_BOT_*`), passo hoje manual no Bitrix (`guia.md`).
- O `BitrixClient` já faz chamadas por instalação com token da plataforma, rate limit por portal, retry e `BitrixError` (`isScopeMissing`). O app já chama `imopenlines.bot.session.*`, então o escopo `imopenlines` está concedido.
- Frontend: detalhe do agente em `app/app/agents/[id]` (layout com abas, contexto do agente, cards como `calendar-card`/`crm-access-card`), wizard em `create-agent-wizard.tsx`, i18n por namespace em `frontend/src/i18n/messages/*`.
- Motivação e escopo: ver `proposal.md`; requisitos: `specs/agent-channel-activation/spec.md`.

## Goals / Non-Goals

**Goals:**
- Ligar/desligar o agente num canal e mostrar o estado real, dentro do app, com UX que um cliente leigo entende.
- Não duplicar estado: o Bitrix é a fonte da verdade.
- Alterar o mínimo do canal (só campos do bot de boas-vindas).

**Non-Goals:**
- Criar/excluir canais, editar fila/horário/CRM/conectores.
- Sincronizar em background ou reconciliar ligações (não há estado local para divergir).
- Vários agentes por canal (o Bitrix admite um bot de boas-vindas por canal).

## Decisions

**D1. Estado lido do Bitrix, sem tabela nova.** O vínculo é `imopenlines.config.get(...).WELCOME_BOT_ID == agent_bot.bot_id` com `WELCOME_BOT_ENABLE = 'Y'`. Sem migration e sem divergência quando o cliente mexe no Bitrix. *Alternativa:* guardar `agent_channel` no banco — rejeitada: ficaria desatualizada a cada alteração manual e exigiria reconciliação.

**D2. Listagem em uma chamada, estado por agente derivado dela.** `imopenlines.config.list.get` com `select` dos campos do bot (`ID, LINE_NAME, ACTIVE, WELCOME_BOT_ENABLE, WELCOME_BOT_ID`) devolve todos os canais; `botId → agente` é resolvido pelo `agent_bot` do tenant. A lista de agentes usa a mesma consulta (uma chamada por portal, não uma por agente) para o selo "Atendendo/Sem canal", com cache curto em memória por tenant (~30 s, invalidado ao ligar/desligar) para respeitar os 2 req/s do portal. *Alternativa:* `config.get` por canal — N chamadas.

**D3. Ligar = `config.update` só com os campos do bot.** `PARAMS: { WELCOME_BOT_ENABLE: 'Y', WELCOME_BOT_ID: <botId>, WELCOME_BOT_JOIN: 'always', WELCOME_BOT_LEFT: 'queue' }` (e `WELCOME_BOT_TIME` preservado se já definido). Desligar = `WELCOME_BOT_ENABLE: 'N'` (mantém o ID para facilitar religar). Nunca enviar o objeto inteiro do canal, para não sobrescrever configurações. *Alternativa:* `imbot`/`imopenlines.bot.*` para anexar o bot — não existe método que defina o bot do canal; só a config.

**D4. Verificar depois de aplicar.** Após `update`, `config.get` do canal; sucesso só se `WELCOME_BOT_ID`/`ENABLE` batem. Mitiga o risco de a doc do `config.update` listar um subconjunto de campos (ver Riscos) e evita falso "pronto".

**D5. Endpoints (`modules/channel`, `@AppAuth()`; ligar/desligar `@AppAuth('manage')`):**
- `GET /app/agents/:id/channel` → estado + canais ligados.
- `GET /app/agents/:id/channel/options` → canais do portal com `currentBot` (`none | this | otherAgent{name} | external`).
- `PUT /app/agents/:id/channel/:lineId` (ligar; corpo `{ replace?: boolean }` — sem `replace` e com outro bot ⇒ 409 `CHANNEL_HAS_OTHER_BOT` com quem atende).
- `DELETE /app/agents/:id/channel/:lineId` (desligar; só se o agente é o bot).
- `GET /app/agent-channels/status` → mapa `agentId → atendendo|sem canal|indisponível` para a lista.
Agente sempre resolvido por `tenantId` da sessão (404 entre tenants). Schemas/tipos em `@gptmaker/contracts`. Erros: `DomainError` com códigos `CHANNEL_*`; `insufficient_scope` e `CONFIG_WRONG_USER_PERMISSION` ⇒ `CHANNEL_NO_PERMISSION` com `details.manualPath`. Agente sem `agent_bot` (ainda não sincronizado) ⇒ dispara `syncAgent` e, se falhar, `CHANNEL_BOT_NOT_READY` ("estamos preparando o agente, tente em instantes").

**D6. UX/UI.**
- Card "Canal de atendimento" no topo da aba Configurações (a primeira coisa que o cliente vê após criar), com selo de estado (verde "Atendendo no canal X" / âmbar "Sem canal — o agente ainda não responde clientes").
- "Colocar para atender" abre um diálogo de **duas etapas curtas**: (1) escolher o canal (cartões com nome, ativo/inativo, quem atende hoje; canal inativo desabilitado com dica), (2) confirmar com resumo do efeito ("Novas conversas do canal X passam a ser atendidas por *Nome do agente*. Fila e horário do canal não mudam.") e, se houver outro bot, aviso destacado de substituição.
- Estados: skeleton ao carregar, vazio (sem canais → passo a passo para criar no Contact Center + "Atualizar lista"), erro com "Tentar de novo", sucesso com confirmação e link "ver canal no Bitrix".
- Selo na lista de agentes e item de checklist "Colocar para atender" no fim do wizard ("Colocar para atender agora" / "Fazer isso depois").
- Linguagem do cliente: "canal", "atender", "conversas"; "bot/webhook" só em ajuda avançada. Foco gerenciado no diálogo, `aria-live` para resultado, operável por teclado; textos em pt-BR/en/es (`agentChannel` novo namespace).
- Sem permissão: card mostra o motivo e o passo manual, sem botões de alteração.

**D7. Auditoria e observabilidade.** Log estruturado (`tenantId`, `agentId`, `lineId`, ação) sem dados do portal além de ids; métrica via `bitrix_request_duration_seconds` já existente; notificação/evento não necessários.

## Risks / Trade-offs

- **[`config.update` pode ignorar `WELCOME_BOT_*`]** A doc do update lista um subconjunto e diz que o resto "corresponde ao `config.add`". → Validar em portal de staging na primeira tarefa; a verificação D4 impede falso sucesso; se não funcionar, a UX degrada para "passo a passo guiado" (abre o canal no Bitrix com instruções) sem perder a seção de estado (leitura continua valendo).
- **[Permissão do usuário/token]** O token da plataforma pode não permitir editar canais para usuários comuns. → Erro tratado em linguagem do cliente (D5) e fallback manual; ligar/desligar restritos a `manage`.
- **[Substituir bot de outro canal/agente]** Pode derrubar um atendimento em produção. → Confirmação explícita mostrando quem sai; `replace` obrigatório na API.
- **[Rate limit 2 req/s]** Lista de agentes com muitos tenants. → Uma chamada por portal + cache curto (D2).
- **[Campos de `WELCOME_BOT_*` exigem canal ativo/CRM]** Canal inativo pode recusar. → Desabilitar canal inativo na seleção e mapear o erro para mensagem clara.
- **[Estado depende da disponibilidade do Bitrix]** Seção pode ficar "indisponível". → Falha isolada ao card; restante da página usa o fluxo normal.

## Migration Plan

Sem migration de banco nem mudança de dados existentes. Deploy normal (develop → staging, validar com portal real; master após validação). Rollback: reverter o deploy; canais já ligados continuam funcionando, pois a configuração vive no Bitrix.

## Achados da validação em portal real (tarefa 1.1)

`imopenlines.config.list.get` (sem parâmetros) num portal de testes devolveu ~120 canais, cada um com a configuração completa, incluindo `WELCOME_BOT_ENABLE` (`Y`/`N`), `WELCOME_BOT_ID` (texto; `"0"` = sem bot), `WELCOME_BOT_JOIN` (`always`/`first`), `WELCOME_BOT_LEFT` (`queue`/`close`) e `WELCOME_BOT_TIME` (segundos). Consequências:
- O formato confere com `parseLine`; o `ID`/`ACTIVE` vêm em texto e `WELCOME_BOT_ID = "0"` vira "sem bot".
- Um mesmo bot atende vários canais no portal (ex.: bots 1188, 1630, 2320), então o estado "atendendo em N canais" é real, não só teórico.
- Portais passam de 100 canais e a página máxima é 200: a listagem agora pagina (`offset`).
- Canais já ligados a bots de terceiros usam `JOIN = first` e `LEFT = close`; ao substituir, o app aplica `always`/`queue` (o agente transfere por `imopenlines.bot.session.*`), o que muda esse comportamento do canal. A confirmação de substituição já mostra quem sai.
- 1.2 confirmada: no canal 248 (antes `WELCOME_BOT_ENABLE=N`, `WELCOME_BOT_ID=0`), o `config.get` depois do `config.update` mostrou `Y` e o bot `2302`; fila, CRM, horário, mensagens e formulário ficaram como estavam. O `update` só com campos do bot funciona e preserva o resto.
- Ainda pendente (1.3): quais usuários conseguem editar canais (o teste foi feito pelo usuário 508).
