# engine-call-payload Specification

## Purpose
Conteúdo das chamadas ao modelo do motor interno, guardado cifrado para diagnóstico no backoffice.

## Requirements

### Requirement: Gravação da request e da response de cada chamada ao modelo
Com `ENGINE_CALL_PAYLOAD_ENABLED` ligado, o motor interno MUST gravar, para cada chamada ao provedor feita numa conversa real, a request completa (modelo, mensagens incluindo o prompt de sistema, ferramentas oferecidas, limite de saída e esforço de raciocínio) e a response completa (texto, chamadas de ferramenta pedidas com argumentos, `finishReason` e tokens). Quando a chamada falhar no provedor, MUST gravar a request e o código do erro, sem a mensagem de erro. O conteúdo MUST ser cifrado e MUST ser ligado à resposta ou à falha pela posição da chamada. Imagens MUST ser substituídas por um marcador, sem o conteúdo. Com a variável desligada (padrão), nada MUST ser gravado. A gravação MUST NOT atrasar nem alterar a resposta ao cliente, e falha ao gravar MUST apenas gerar log.

#### Scenario: Resposta com ferramenta
- **WHEN** o modelo pede uma ferramenta e depois responde com texto
- **THEN** há dois conteúdos (posições 0 e 1); a request da posição 1 inclui o resultado da ferramenta e a response da posição 0 inclui o nome e os argumentos da chamada pedida

#### Scenario: Nova tentativa com empurrão
- **WHEN** a primeira resposta depois da ferramenta vem vazia e o motor repete com a instrução de responder em texto
- **THEN** a request da nova chamada contém a instrução e a response da anterior aparece vazia no seu conteúdo

#### Scenario: Chamada que falhou no provedor
- **WHEN** o provedor devolve erro numa chamada
- **THEN** o conteúdo guarda a request e o tipo do erro, e não guarda a mensagem do erro

#### Scenario: Imagem na mensagem do cliente
- **WHEN** a mensagem do cliente tem imagem
- **THEN** a request grava um marcador com o tamanho, nunca o base64

#### Scenario: Gravação desligada
- **WHEN** `ENGINE_CALL_PAYLOAD_ENABLED` não está ligado
- **THEN** nenhum conteúdo é gravado e as rodadas seguem como antes

#### Scenario: Teste do agente
- **WHEN** a resposta vem do chat de teste do agente
- **THEN** nenhum conteúdo é gravado

### Requirement: Expiração do conteúdo em 7 dias
O conteúdo de cada chamada MUST ser apagado depois de `ENGINE_CALL_PAYLOAD_RETENTION_DAYS` dias (padrão 7) pelo job de retenção, em lotes, sem apagar as rodadas, as falhas nem o rastro. Conteúdo apagado ou nunca gravado MUST ser tratado como expirado na leitura, sem erro.

#### Scenario: Conteúdo vencido
- **WHEN** o job roda e há conteúdo com mais de 7 dias
- **THEN** o conteúdo é apagado e a linha da rodada continua com seus números

#### Scenario: Retenção independente do histórico
- **WHEN** o job roda e o histórico ainda está dentro dos 90 dias
- **THEN** as mensagens continuam e só o conteúdo com mais de 7 dias é apagado

### Requirement: Leitura do conteúdo só no backoffice, com auditoria
O backoffice MUST poder ler a request e a response de uma chamada por rota própria, que MUST gravar a auditoria `agent.chats.view` (apenas ids) antes de responder e MUST falhar com 503 se a auditoria não for gravada. O conteúdo MUST ser decifrado só nessa rota; o portal e as demais rotas MUST NOT recebê-lo. Agente de outro tenant MUST responder 404. A resposta MUST indicar `expired`, `truncated` e `errorKind`.

#### Scenario: Leitura
- **WHEN** um operador abre o conteúdo de uma chamada recente
- **THEN** a auditoria é gravada antes e a rota devolve request e response

#### Scenario: Auditoria indisponível
- **WHEN** a gravação da auditoria falha
- **THEN** a rota responde 503 e não devolve o conteúdo

#### Scenario: Conteúdo expirado
- **WHEN** a chamada tem mais de 7 dias
- **THEN** a rota responde `expired: true` sem request nem response

#### Scenario: Outro tenant
- **WHEN** o agente pertence a outro tenant
- **THEN** a rota responde 404

### Requirement: Modal da chamada no backoffice
Cada linha da tabela "Chamadas ao modelo", no rastro da resposta e no detalhe da falha, MUST ser clicável e abrir um modal com as abas Request e Response, em JSON legível e com botão de copiar. O modal MUST avisar quando o conteúdo estiver truncado, expirado ou não gravado, e MUST mostrar o código do erro quando a chamada falhou. O portal MUST NOT mostrar linha clicável nem o modal.

#### Scenario: Abrir uma chamada
- **WHEN** o operador clica na linha de uma chamada com conteúdo
- **THEN** o modal abre na aba Request, e a aba Response mostra o texto e as ferramentas pedidas

#### Scenario: Conteúdo expirado
- **WHEN** o operador clica numa chamada com mais de 7 dias
- **THEN** o modal diz que o conteúdo expirou, sem abas vazias

#### Scenario: Teclado
- **WHEN** o operador usa Tab e Enter na linha
- **THEN** o modal abre do mesmo jeito
