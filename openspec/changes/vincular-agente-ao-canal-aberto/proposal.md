# Proposal

## Why

Hoje o cliente cria o atendente de IA no app e, para ele começar a atender, precisa sair do app, abrir o **Contact Center → Canais abertos** do Bitrix24, entrar nas configurações do canal e selecionar o agente na seção **Chatbot** (passo a passo em `help-skill/content/guia.md`). É o ponto em que mais gente trava: o agente existe, mas "não responde", e o motivo está fora do app.

O app já registra um bot de Linha Aberta por agente (`imbot.v2.Bot.register`, `isSupportOpenline`) e já usa o escopo `imopenlines`. O Bitrix expõe `imopenlines.config.list.get` e `imopenlines.config.update` (campos `WELCOME_BOT_ENABLE/ID/JOIN/TIME/LEFT`), então dá para listar os canais e ligar o agente a um deles sem o cliente sair do app.

## What Changes

- Nova seção **Canal de atendimento** no detalhe do atendente de IA (`/app/agents/[id]`), que mostra em linguagem simples **onde o agente está atendendo** e permite **ligar/desligar** o agente num canal aberto do portal.
- O cliente escolhe o canal numa lista (nome, se está ativo, e qual agente/bot já o atende), confirma, e o app aplica a configuração do bot no canal via Bitrix. Sem ir ao Bitrix.
- **Estado claro e verificável**: "Atendendo no canal X", "Não está em nenhum canal", "Canal Y já usa outro agente/bot" (com aviso do que será substituído antes de confirmar), "Sem permissão no Bitrix para alterar canais" (com o caminho manual de fallback).
- Estado sempre lido do Bitrix (fonte da verdade) para refletir mudanças feitas manualmente no portal; nada é cacheado como verdade no banco.
- Fluxo de criação do agente ganha um passo final opcional "Colocar para atender agora" que leva o cliente direto a essa escolha, e a tela de agente sem canal mostra um aviso/CTA visível.
- Comportamento seguro ao ligar: o app só altera os campos do bot do canal (bot de boas-vindas), preservando fila, horário, CRM e demais configurações do canal; transferência para humano continua pelas regras existentes.
- Ajuda e guia do cliente (`guia.md`, página de ajuda, tutorial da landing) passam a descrever o caminho dentro do app; o caminho manual permanece como alternativa.
- **Fora do escopo**: criar/excluir canais abertos, editar fila/horário/CRM do canal, conectores (WhatsApp, Instagram etc.) — continuam no Bitrix.

## Capabilities

### New Capabilities
- `agent-channel-activation`: listar canais abertos do portal, ligar/desligar o agente num canal pelo app, exibir o estado (onde atende, conflitos, falta de permissão) e orientar o cliente com UX clara.

### Modified Capabilities
<!-- Nenhuma spec viva em openspec/specs/ muda requisito: `bitrix-chatbot-channel` ainda vive na change bitrix-gptmaker-agents-platform (não arquivada); esta capacidade é aditiva. -->

## Impact

- **Backend**: `modules/channel` (novo serviço de ativação de canal sobre `BitrixClient`: `imopenlines.config.list.get`, `imopenlines.config.get`, `imopenlines.config.update`), novos endpoints `@AppAuth()` em `/app/agents/:id/channel`, erros de domínio próprios; mapeamento de `insufficient_scope`/`CONFIG_WRONG_USER_PERMISSION`. Sem migration (estado lido do Bitrix); `agent_bot` já guarda o `botId`.
- **Contracts**: schemas/tipos de canal e estado de ativação em `packages/contracts`.
- **Frontend**: nova card/aba em `app/app/agents/[id]`, passo no wizard de criação, i18n (pt-BR/en/es) e testes de componente.
- **Bitrix/plataforma**: depende do escopo `imopenlines` do app e de o usuário da sessão poder editar canais abertos; **a ser validado em portal real** (staging) que `config.update` aceita os campos `WELCOME_BOT_*` (a doc lista só um subconjunto no update, mas diz usar o mesmo conjunto do `config.add`).
- **Docs**: `help-skill/content/guia.md`, `help.json`, tutorial da landing (`screens-channel.tsx`).
