# Spec Delta

## MODIFIED Requirements

### Requirement: Ativação do CRM por agente
O administrador MUST poder ativar e desativar o acesso ao CRM de cada agente no painel. Ao ativar num agente do GPTMaker, o sistema MUST gerar uma credencial exclusiva do agente (guardada cifrada e como hash, nunca exibida) e criar no agente do GPTMaker, pela API, a intenção de sistema "Consultar cliente no CRM" e a conexão MCP do app, ambas autenticadas com essa credencial, deixando as ferramentas MCP ativas. Falha no GPTMaker MUST deixar o acesso no estado de erro, com opção de tentar de novo, sem acesso parcial ativo. Ao desativar, a credencial MUST ser invalidada imediatamente e a intenção e a conexão MUST ser removidas do GPTMaker. Num agente de motor interno, ativar MUST apenas habilitar o acesso, sem gerar credencial e sem criar intenção de sistema nem conexão MCP, e desativar MUST desabilitá-lo na mesma hora; as ferramentas de CRM do motor interno seguem a capacidade `agent-engine-tools`.

#### Scenario: Ativação bem-sucedida
- **WHEN** o administrador ativa o CRM de um agente e o GPTMaker aceita a intenção e a conexão MCP
- **THEN** o agente passa a ter a intenção "Consultar cliente no CRM" e as ferramentas MCP ativas, e o painel mostra o estado "conectado"

#### Scenario: Falha no GPTMaker
- **WHEN** o GPTMaker recusa ou não responde à criação da conexão MCP
- **THEN** o que já foi criado é desfeito, o painel mostra o estado "erro" com a opção "tentar de novo" e chamadas com a credencial são recusadas

#### Scenario: Desativação
- **WHEN** o administrador desativa o CRM do agente
- **THEN** chamadas seguintes com a credencial anterior são recusadas como não autorizadas e a intenção e a conexão MCP deixam de existir no agente do GPTMaker

#### Scenario: Intenção de sistema fora da lista do cliente
- **WHEN** o administrador abre a lista de intenções do agente ou tenta criar uma intenção com o nome "Consultar cliente no CRM"
- **THEN** a intenção de sistema não aparece na lista e o nome é recusado como reservado

#### Scenario: Ativação em agente de motor interno
- **WHEN** o administrador ativa o CRM de um agente de motor interno
- **THEN** o painel mostra o estado "conectado" sem chamar o GPTMaker, sem credencial e sem criar intenção de sistema nem conexão MCP

#### Scenario: Desativação em agente de motor interno
- **WHEN** o administrador desativa o CRM de um agente de motor interno
- **THEN** o painel mostra o estado "desativado" e as ferramentas de CRM deixam de ser oferecidas ao modelo

### Requirement: Autenticação e isolamento
Toda chamada à intenção de sistema ou ao servidor MCP MUST apresentar a credencial de um agente não removido, com CRM ativo, de tenant instalado. A credencial MUST determinar o tenant e o portal Bitrix24 consultados; nenhum dado da chamada pode apontar para outro tenant. Chamadas sem credencial válida MUST ser recusadas como não autorizadas, sem consultar o Bitrix24 e sem revelar se o agente existe. No motor interno não há credencial: as ferramentas são chamadas pelo próprio motor, o tenant e o agente MUST vir da conversa em andamento, e a chamada MUST ser recusada, sem consultar o Bitrix24, se o agente estiver removido ou inativo, o CRM estiver desabilitado ou o tenant não estiver ativo.

#### Scenario: Credencial inválida
- **WHEN** chega uma chamada com credencial inexistente ou de agente removido
- **THEN** o sistema responde não autorizado e não consulta o Bitrix24

#### Scenario: Agente inativo
- **WHEN** chega uma chamada de um agente inativado ou de tenant desinstalado
- **THEN** o sistema recusa a chamada e não consulta o Bitrix24

#### Scenario: Conversa de outro tenant
- **WHEN** a intenção recebe um identificador de chat cujo tenant difere do tenant da credencial
- **THEN** o cliente é tratado como não identificado

#### Scenario: Motor interno com CRM desabilitado
- **WHEN** o modelo de um agente de motor interno com o CRM desabilitado pede uma ferramenta de CRM
- **THEN** nada é consultado no Bitrix24 e o modelo recebe que a ferramenta não existe

#### Scenario: Motor interno com tenant inativo
- **WHEN** uma ferramenta de CRM é pedida numa conversa de um tenant que não está ativo
- **THEN** nada é consultado no Bitrix24 e o modelo recebe a orientação de responder sem os dados do CRM
