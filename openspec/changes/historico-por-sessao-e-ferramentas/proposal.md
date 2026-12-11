## Why

No staging, a Amanda BOT chamou `consultar_cliente` em todas as mensagens de uma conversa, embora o comportamento diga para consultar só na primeira. Dois defeitos do histórico do motor interno alimentam isso: ele só guarda o texto de cliente e resposta, então o modelo não enxerga o que a ferramenta devolveu nas mensagens anteriores e consulta de novo; e ele é indexado só pelo diálogo, que o Bitrix reaproveita ao fechar e reabrir a conversa, então a sessão nova herda tudo da anterior (até 90 dias) e a "primeira mensagem" deixa de existir.

## What Changes

- O motor interno passa a guardar o resultado das ferramentas de consulta ao CRM executadas numa resposta (só as que terminaram bem, truncado, cifrado) e a devolvê-lo ao modelo nas mensagens seguintes da mesma sessão, num bloco delimitado do prompt de sistema, declarado como informação já obtida e não como instrução.
- O evento `ONIMBOTV2JOINCHAT` passa a marcar o início da sessão do diálogo (`dialog_state.session_started_at`). O histórico e os resultados de ferramenta enviados ao modelo são só os posteriores a esse instante; nada é apagado, a retenção de 90 dias continua.
- A marcação é idempotente: entrega duplicada ou atrasada do evento não zera uma conversa em andamento.
- Diálogo sem marca (anterior a esta change, ou teste do agente) mantém o comportamento atual.

## Capabilities

### New Capabilities

(nenhuma)

### Modified Capabilities

- `internal-engine`: o histórico enviado ao modelo passa a ser o da sessão atual do diálogo e inclui os resultados de ferramenta; o histórico guardado passa a conter esses resultados (e a spec passa a dizer que o conteúdo não aparece no backoffice, o que já valia no código); novo requisito para o início de sessão.
- `agent-engine-tools`: a regra "resultado de CRM nunca vai ao histórico" vira "só cifrado, truncado e na sessão"; a proibição de log continua.

## Impact

- Banco: coluna nova `dialog_state.session_started_at` (migration nova, nula por padrão, sem backfill). `conversation_message` já tem o papel `TOOL`, reservado; sem alteração de schema nela.
- Código: `channel/bot-events.service.ts` (marca a sessão no JOINCHAT), `engine/internal.engine.ts` (leitura da sessão, coleta dos resultados, bloco no prompt), `engine/internal-prompt.ts`, `engine/conversation-history.*` (filtro por início de sessão, gravação e leitura de `TOOL`).
- Privacidade: o resultado de ferramenta de CRM traz dados do cliente final; fica cifrado (`FieldCipher`), fora de log e sob a mesma retenção do histórico. Não aparece no backoffice.
- Sem mudança de API pública, de contratos nem de frontend.
