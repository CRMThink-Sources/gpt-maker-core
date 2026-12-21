# Spec Delta

## Purpose

Mostra ao cliente do portal, por agente, o que o agente fez no período: conversas, quantas seguiram sem transferência e quantas foram transferidas para um atendente (e por quê), mensagens respondidas e os horários de maior movimento.

## ADDED Requirements

### Requirement: Evento de transferência
O sistema MUST gravar um evento de transferência (`handoff_event`) com tenant, agente, diálogo, motivo e data sempre que uma conversa for transferida a um atendente humano com sucesso, em todos os pontos que transferem: pedido do agente por intenção, limite, inatividade, fora do horário, mensagem enviada pelo CRM, falta de crédito e falha de entrega. O motivo MUST ser um dos valores `INTENTION`, `LIMIT`, `INACTIVITY`, `OUT_OF_HOURS`, `CRM_OUTBOUND`, `NO_CREDIT` ou `FAILURE`. O evento MUST NOT conter texto de conversa nem dado pessoal. Um diálogo transferido duas vezes MUST gerar dois eventos. Transferência ignorada (agente desconhecido), com falha transitória ou que falhou (`transfer-failed`) MUST NOT gerar evento. Recusa definitiva do Bitrix24 (por exemplo, diálogo que já está com um operador), tolerada pela transferência, MUST contar como transferência concluída e gerar o evento; o evento também MUST ser gravado quando o diálogo não tem chat da Linha Aberta.

#### Scenario: Agente pede a transferência
- **WHEN** a transferência é concluída por uma intenção do agente
- **THEN** um evento com motivo `INTENTION`, o agente e o diálogo fica gravado

#### Scenario: Falta de crédito e falha de entrega
- **WHEN** `NoCreditHandler` ou `DeliveryFailureHandler` transfere a conversa
- **THEN** o evento é gravado com motivo `NO_CREDIT` ou `FAILURE`, respectivamente

#### Scenario: Transferência que falha
- **WHEN** a transferência não é concluída (agente desconhecido, falha transitória lançada)
- **THEN** nenhum evento é gravado

#### Scenario: Handler com transfer-failed
- **WHEN** `NoCreditHandler` ou `DeliveryFailureHandler` recebe `transfer-failed`
- **THEN** nenhum evento é gravado

#### Scenario: Recusa definitiva do Bitrix24
- **WHEN** o Bitrix24 recusa definitivamente a transferência (diálogo já com um operador)
- **THEN** a transferência conta como concluída e o evento é gravado

### Requirement: Evento idempotente e tolerante a falha
A gravação do evento MUST ser idempotente por `(tenant, diálogo, ref)`, em que `ref` é o id da transferência (`note.id`; `msg:<messageId>` em `NoCreditHandler` e `DeliveryFailureHandler`): repetir a gravação com o mesmo trio MUST NOT duplicar o evento. O `record` pode ser aguardado pela transferência, mas MUST NEVER lançar: erro ao gravar MUST gerar apenas log, sem desfazer nem derrubar a transferência nem mudar o resultado devolvido por `HumanHandoff.start`.

#### Scenario: Repetição da mesma transferência
- **WHEN** a gravação é chamada duas vezes com o mesmo `ref`
- **THEN** existe um único evento

#### Scenario: Banco indisponível
- **WHEN** a gravação do evento falha
- **THEN** a transferência segue normalmente e só um log é emitido

### Requirement: Consulta de resultados do agente
O sistema MUST oferecer `GET app/agents/:agentId/resultados?days=7|30|90` (padrão 30) com permissão de gestão, sempre filtrada pelo `tenantId` da sessão, para agentes dos dois motores. A resposta MUST trazer: `days`, `conversations` (diálogos distintos com mensagem de entrada atendida no período, isto é, com status fora de `SKIPPED_INACTIVE`, `SKIPPED_HUMAN` e `SKIPPED_OUT_OF_HOURS`, união com os diálogos com evento de transferência no período), `handedOff` (diálogos distintos com evento no período), `withoutHandoff` (`conversations` − `handedOff`, nunca negativo), `repliedMessages` (mensagens com status respondido), `handoffsByReason` (todos os eventos do período por motivo), `heatmap` (7 linhas, domingo = 0, × 24 horas, todas as mensagens de entrada, de qualquer status), `timezone` e `trackingSince` (data do primeiro evento do agente, ou nulo). Dia da semana e hora MUST seguir o fuso do horário de atendimento do agente, ou `America/Sao_Paulo` na falta dele. A agregação MUST ser feita em SQL. Agente de outro tenant, agente removido (`DELETED`) ou `agentId` inválido MUST responder 404; `days` fora de 7, 30 e 90 MUST responder 400; sem permissão de gestão MUST responder 403.

#### Scenario: Totais do período
- **WHEN** o agente teve 128 conversas e 32 delas, uma com dois eventos, foram transferidas
- **THEN** `conversations` é 128, `handedOff` é 32 e `withoutHandoff` é 96

#### Scenario: Diálogo que o agente não atendeu
- **WHEN** um diálogo só tem mensagens de entrada `SKIPPED_INACTIVE`, `SKIPPED_HUMAN` ou `SKIPPED_OUT_OF_HOURS` e nenhum evento de transferência
- **THEN** ele não conta em `conversations`, mas suas mensagens entram no `heatmap`

#### Scenario: Fora do horário transferido
- **WHEN** um diálogo só tem entrada `SKIPPED_OUT_OF_HOURS` mas teve evento de transferência no período
- **THEN** ele conta em `conversations` e em `handedOff`

#### Scenario: Período padrão
- **WHEN** a rota é chamada sem `days`
- **THEN** a resposta traz `days` igual a 30

#### Scenario: Agente removido
- **WHEN** o agente está com status `DELETED`
- **THEN** a resposta é 404

#### Scenario: Janela do período
- **WHEN** existe um evento de 40 dias atrás e `days=30`
- **THEN** o evento não entra nos números nem nos motivos

#### Scenario: Fuso do mapa de calor
- **WHEN** uma mensagem chega às 02h30 UTC e o fuso é `America/Sao_Paulo`
- **THEN** ela conta na hora 23 do dia anterior

#### Scenario: Fuso do agente
- **WHEN** o agente tem horário de atendimento em outro fuso
- **THEN** o mapa de calor usa esse fuso e `timezone` o informa

#### Scenario: Agente sem dados
- **WHEN** o agente não teve conversas nem transferências
- **THEN** os números são zero e `trackingSince` é nulo

#### Scenario: Outro tenant e parâmetros inválidos
- **WHEN** a rota é chamada com agente de outro tenant, `agentId` que não é UUID, `days=15` ou sem permissão de gestão
- **THEN** a resposta é 404, 404, 400 e 403, respectivamente

### Requirement: Aba Resultados no portal
O portal MUST mostrar a aba **Resultados** em todo agente, de qualquer motor, em `/app/agents/[id]/resultados`, com seletor de período de 7, 30 e 90 dias (padrão 30, trocar refaz a consulta), quatro números (conversas, sem transferência com %, transferidas com %, mensagens respondidas), transferências por motivo em barras com rótulos em português (e nos demais idiomas suportados) e mapa de calor por dia da semana × hora, cuja dica de cada célula fala em mensagens (não em conversas). A tela MUST tratar carregando, erro e vazio ("ainda sem conversas no período" quando não há conversas) e MUST avisar que os motivos são contados desde a data de `trackingSince` quando ela existe. A tela MUST usar "sem transferência" e MUST NOT usar "resolvida" nem afirmar satisfação ou resolução.

#### Scenario: Quatro números
- **WHEN** o cliente abre a aba com dados
- **THEN** vê conversas, "Sem transferência" com %, transferidas com % e mensagens respondidas

#### Scenario: Troca de período
- **WHEN** o cliente escolhe 7 dias
- **THEN** a tela refaz a consulta com `days=7`, some com os números do período anterior e mostra o carregamento

#### Scenario: Erro após a troca de período
- **WHEN** a consulta do novo período falha
- **THEN** a tela mostra o erro e nenhum número do período anterior

#### Scenario: Sem conversas
- **WHEN** `conversations` é zero
- **THEN** a tela mostra "ainda sem conversas no período"

#### Scenario: Aviso de histórico
- **WHEN** `trackingSince` existe
- **THEN** a tela avisa que os motivos são contados desde essa data

#### Scenario: Vocabulário
- **WHEN** a tela é exibida em qualquer idioma
- **THEN** o texto "resolvida" não aparece em lugar nenhum

#### Scenario: Agente do motor GPTMaker
- **WHEN** o agente usa o motor GPTMaker
- **THEN** a aba Resultados é mostrada normalmente
