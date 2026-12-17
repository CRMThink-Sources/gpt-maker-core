# agent-engine-tools Specification

## MODIFIED Requirements

### Requirement: Ferramentas oferecidas ao modelo
O motor interno MUST oferecer ao modelo, a cada mensagem, uma ferramenta por intenção ativa do agente, as ferramentas ativas das conexões MCP conectadas do agente e, se o acesso ao CRM do agente estiver habilitado, as ferramentas de CRM `consultar_cliente`, `negocios_do_cliente` e `etapas_do_funil`. Cada ferramenta de intenção MUST descrever quando usar (o texto da intenção) e pedir os campos da intenção, com os obrigatórios marcados como tais. Cada ferramenta MCP MUST ser oferecida com a descrição e o esquema de entrada do servidor. O motor MUST NOT oferecer intenção inativa, apagada ou de outro agente ou tenant, ferramenta MCP desativada ou de conexão que não esteja conectada ou que seja de outro agente ou tenant, nem ferramentas de agenda. Um agente sem intenção ativa, sem ferramenta MCP ativa e sem CRM habilitado MUST conversar sem ferramentas.

#### Scenario: Intenção ativa vira ferramenta
- **WHEN** um agente de motor interno com uma intenção ativa que coleta nome e telefone recebe uma mensagem
- **THEN** o modelo recebe essa intenção como ferramenta, com nome e telefone como campos e o texto de quando usar

#### Scenario: Intenção desativada
- **WHEN** a intenção foi desativada ou apagada
- **THEN** o modelo não a recebe e nenhuma chamada a ela é executada

#### Scenario: Ferramenta MCP ativa
- **WHEN** o agente tem uma conexão MCP conectada com uma ferramenta ativa
- **THEN** o modelo recebe essa ferramenta com a descrição e o esquema do servidor

#### Scenario: CRM habilitado
- **WHEN** o acesso ao CRM do agente está habilitado
- **THEN** o modelo recebe as três ferramentas de CRM

#### Scenario: CRM desabilitado
- **WHEN** o acesso ao CRM do agente está desabilitado
- **THEN** o modelo não recebe ferramentas de CRM

#### Scenario: Sem ferramentas
- **WHEN** o agente não tem intenção ativa, ferramenta MCP ativa nem CRM habilitado
- **THEN** a conversa segue como antes, sem ferramentas na chamada ao modelo

### Requirement: Falha de ferramenta e isolamento
Falha de ferramenta MUST voltar ao modelo como texto amigável em português, nunca como erro técnico, pilha, URL, cabeçalho ou segredo, e MUST NOT derrubar a conversa. Ferramenta desconhecida ou argumentos inválidos pedidos pelo modelo MUST voltar ao modelo como erro de uso da ferramenta, sem executar nada. Toda ferramenta, inclusive as MCP, MUST operar só sobre dados do tenant e do agente da conversa; nenhum argumento do modelo pode apontar para outro tenant ou agente.

#### Scenario: Falha amigável
- **WHEN** uma ferramenta falha por erro interno
- **THEN** o modelo recebe um texto em português orientando a pedir desculpas e dizer que a equipe vai verificar, e a conversa continua

#### Scenario: Ferramenta inexistente
- **WHEN** o modelo pede uma ferramenta que não foi oferecida
- **THEN** nada é executado e o modelo recebe que a ferramenta não existe

#### Scenario: Argumentos inválidos
- **WHEN** o modelo chama uma intenção sem um campo obrigatório ou com valor de tipo errado
- **THEN** a intenção não é executada e o modelo recebe quais campos precisa corrigir

#### Scenario: Intenção de outro agente
- **WHEN** o modelo cita o identificador de uma intenção de outro agente ou tenant
- **THEN** nada é executado e o modelo recebe que a ferramenta não existe

#### Scenario: Servidor MCP fora do ar
- **WHEN** o servidor MCP do cliente não responde ou recusa a chamada
- **THEN** o modelo recebe o texto amigável de indisponibilidade, sem URL nem detalhe técnico, e a conversa continua
