## ADDED Requirements

### Requirement: Resposta vazia depois de ferramenta executada
Quando o modelo do motor interno responde sem texto depois de uma ou mais ferramentas desta mensagem terem terminado com sucesso, o motor MUST fazer a nova tentativa incluindo uma instrução ao modelo para responder ao cliente em texto com base nos resultados, sem repetir as ações. Se a resposta ainda vier vazia, o motor MUST entregar ao cliente uma resposta neutra curta, sem prometer transferência, em vez de falhar a mensagem, e MUST NOT encaminhar o diálogo a um atendente por esse motivo. O motor MUST registrar em log, sem o conteúdo da conversa, que a resposta veio do plano B. A instrução e a resposta neutra MUST NOT alterar o histórico enviado ao modelo nas mensagens seguintes além da resposta entregue. Sem ferramenta executada com sucesso, o tratamento de resposta vazia MUST seguir como antes (uma nova tentativa com mais espaço e, persistindo, falha permanente).

#### Scenario: Modelo responde depois do empurrão
- **WHEN** o modelo chama uma ferramenta que termina bem, responde vazio, e responde com texto na nova tentativa
- **THEN** o cliente recebe a resposta do modelo e nenhum atendente é acionado

#### Scenario: Ainda vazio com ferramenta ok
- **WHEN** a ferramenta terminou bem e o modelo continua respondendo vazio na nova tentativa
- **THEN** o cliente recebe a resposta neutra, o diálogo não é transferido por falha e o fato é registrado em log

#### Scenario: Vazio sem ferramenta
- **WHEN** o modelo responde vazio sem nenhuma ferramenta executada com sucesso nesta mensagem
- **THEN** o motor tenta uma vez de novo com mais espaço e, se persistir, a mensagem falha como antes e a conversa segue para um atendente

#### Scenario: Ferramenta que falhou
- **WHEN** a única ferramenta chamada terminou com falha e o modelo responde vazio
- **THEN** vale o tratamento de vazio sem ferramenta bem-sucedida
