# Design

## Context

Há três caminhos de transferência: `HumanHandoff.start` (intenção, limite diário, mensagem do CRM, fora do horário, inatividade), `NoCreditHandler` e `DeliveryFailureHandler`, os dois últimos chamando `imopenlines.bot.session.operator` direto. O histórico do motor interno (`conversation_message`, com resultados de ferramenta no papel `TOOL`) não contém as mensagens que o gate barrou (fora do horário, sem crédito, CRM). Motivação em proposal.md.

## Goals / Non-Goals

**Goals:** um só ponto de geração e publicação; nenhum risco para a transferência; sem migration.

**Non-Goals:** agentes do GPTMaker; configuração por agente; guardar a nota no nosso banco; retentativa dedicada.

## Decisions

### D1. Na própria transferência, antes de passar a conversa
Os três caminhos geram e publicam a nota **antes** de chamar `imopenlines.bot.session.*`: no teste no staging, enviada depois, ela foi recusada com `ACCESS_DENIED`, porque o bot já não estava no chat. A transferência passa a esperar o resumo, com teto de 10 s para o modelo (depois disso sai a nota sem IA), e nenhuma falha da nota a impede. Alternativa descartada: fila própria depois da transferência, que era a decisão anterior.

### D2. Uma nota por transferência
`SET NX` no Redis por tenant + diálogo + id da transferência (a mensagem que a provocou; na inatividade, o degrau e a marca da última resposta). Assim a retentativa não duplica e uma transferência posterior gera outra nota.

### D3. Resumo no `engine`, entrega no `channel`
O `engine` expõe o gerador (modelo fixo pelo `OpenRouterChatClient`, sem ferramentas, saída curta e estruturada); o `channel` monta o motivo, o contato (`dialog_state.contact_name`) e publica. Segue a fronteira atual (`channel` importa `engine`). O modelo vem de `HANDOFF_NOTE_MODEL` (padrão `anthropic/claude-haiku-5.5`; US$ 0,10 / 0,50 por milhão de tokens de entrada / saída em prompts de até 100 mil tokens), igual para todos os agentes. Ele pensa por padrão: usar esforço de raciocínio baixo e reservar saída suficiente para a resposta não sair vazia. Alternativa: o modelo do agente, descartada porque o custo variaria por portal e uma falha dele derrubaria também o resumo.

### D4. Reserva sem IA
Erro, tempo esgotado, saída inválida ou transferência por falta de créditos ⇒ modelo de texto fixo com contato, últimas 3 mensagens do contato (truncadas), nomes das ferramentas executadas e motivo.

### D5. Uso registrado em `engine_usage` com `source = 'handoff_note'`
A coluna é texto, sem migration. `engine_usage.model_id` é obrigatório e aponta para o catálogo, então o modelo de `HANDOFF_NOTE_MODEL` precisa estar cadastrado em Backoffice → Modelos (não precisa ser liberado a portal); sem cadastro, a nota sai do mesmo jeito e o custo vai só para o log, com aviso. As consultas de uso/custo do backoffice e a métrica de margem precisam tratar essa origem como custo que não é resposta.

### D6. Local da nota: dentro da conversa
Decisão do usuário: o resumo fica na própria conversa, não na linha do tempo do CRM. A documentação não mostra um método REST para mensagem oculta na Linha Aberta, então a nota sai como mensagem de sistema do bot (`imbot.v2.Chat.Message.send` com `system: true`), com os colchetes trocados por parênteses para não interpretar BB-code.

`system: true` **não** é presumido seguro: o aviso de falta de créditos usa essa opção e é dirigido ao cliente. A chave fica desligada na produção até o teste no staging, com um contato externo real, mostrar que ele não recebe a nota em nenhum canal testado (tarefa 1.1). Se receber, este método é descartado. O teste também precisa mostrar se o bot ainda consegue escrever depois de `imopenlines.bot.session.operator`, que o retira do chat.

### D7. Chave de ambiente
`HANDOFF_NOTE_ENABLED` (padrão `false`): liga no staging e depois na produção; desligar é o rollback.

## Risks / Trade-offs

- [Nota chega ao cliente] → D6: teste com contato externo no staging antes de ligar a chave na produção.
- [Modelo inventa informação] → instrução de usar só a conversa; nota curta e identificada como resumo automático.
- [Contato pede na conversa que a nota diga algo] → o histórico entra como dado, sem ferramentas; o pior caso é um texto errado, lido por um atendente.
- [Custo extra por transferência] → medido (D5).
- [Transferência espera o resumo (cerca de 3 s no primeiro teste, teto de 10 s no modelo)] → aceito.

## Migration Plan

Deploy com a chave desligada; ligar no staging e validar; ligar na produção. Rollback: desligar a chave.
