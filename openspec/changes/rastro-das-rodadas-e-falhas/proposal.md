## Why

A janela "O que o atendente usou nesta resposta" mostra o prompt, o conhecimento e as ferramentas, mas não o que o provedor devolveu em cada chamada ao modelo, e uma mensagem que falha não deixa rastro nenhum. No staging (10/12/2026) uma conversa chamou `registrar_qualificacao` e o modelo respondeu vazio duas vezes (2 tokens, `finishReason: stop`): a mensagem foi para a DLQ, o diálogo foi transferido ao operador e a janela não tinha nada para mostrar. A causa só apareceu lendo os logs do worker por SSH e decifrando o banco à mão. Quem analisa conversas (suporte e time do produto) precisa ver isso na própria tela.

## What Changes

- **Chamadas ao modelo (rodadas):** cada resposta grava, sem texto de conversa, uma linha por chamada ao provedor: `finishReason`, tokens de entrada e saída, duração, quantas ferramentas pediu e se foi nova tentativa, nova tentativa com empurrão ou resposta neutra (plano B da change `resposta-vazia-apos-ferramenta`). O backoffice vê isso numa seção "Chamadas ao modelo" da janela do rastro; tokens continuam só no backoffice (expõem a margem).
- **Falhas de resposta:** quando o motor interno não consegue responder uma mensagem do cliente, grava-se um registro da falha com o motivo (código, sem conteúdo), o número de tentativas, as rodadas e as ferramentas que rodaram até ali, e se o diálogo foi transferido ao operador por isso.
- **Na lista de mensagens:** a falha aparece entre as mensagens do diálogo como um aviso ("A resposta falhou e o diálogo foi para o atendente"). O portal vê o aviso e a categoria do motivo; o backoffice vê o detalhe técnico.
- Retenção igual à do histórico; sem texto de conversa nem argumentos em nenhum dos dois registros novos.

## Capabilities

### New Capabilities
- `engine-call-trace`: rastro das chamadas ao modelo por resposta e registro de falhas de resposta do motor interno, com a visão no portal e no backoffice.

### Modified Capabilities
<!-- nenhuma: o rastro da resposta ainda está na change em andamento `rastro-da-resposta-do-agente` e não tem spec viva -->

## Impact

- Banco: coluna `rounds` (jsonb, sem texto) em `engine_response_trace` e tabela nova `engine_failure_trace` (migration).
- Backend: `engine` (coleta das rodadas em `converse`, gravação da falha em `reply`), `channel` (marca de transferência no `DeliveryFailureHandler`, por porta exportada do `engine`), `chats` (itens de falha na lista, `rounds` no rastro do backoffice), job de retenção.
- Contratos: `agent-chats.ts` (item de falha, `TraceRoundView`) e `admin-agent.ts` se preciso.
- Frontend: janela do rastro (seção de chamadas ao modelo, admin), lista de conversas (aviso de falha) e i18n pt-BR/en/es.
- Depende de `resposta-vazia-apos-ferramenta` ter sido integrada (o plano B é uma das marcas das rodadas) e herda as regras de auditoria `agent.chats.view` já existentes.
