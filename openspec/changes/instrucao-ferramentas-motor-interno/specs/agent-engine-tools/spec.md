## ADDED Requirements

### Requirement: Guia das ferramentas no prompt do motor interno
Quando o agente tem ferramentas, o prompt de sistema do motor interno MUST incluir um guia que liga o nome com que as instruções citam uma ação ao nome da ferramenta oferecida ao modelo: para cada ferramenta de intenção, o nome da intenção; para `consultar_cliente`, "Consultar cliente no CRM"; para cada ferramenta MCP, o nome original da ferramenta no servidor. O guia MUST dizer que, quando as instruções mandam usar uma ação ou ferramenta pelo nome, o modelo chama a ferramenta correspondente, e que uma instrução para a primeira mensagem vale para a primeira mensagem da sessão. Ferramenta sem nome de cliente, ou com nome igual ao técnico, MUST NOT gerar linha no guia. O guia MUST NOT alterar o nome nem a definição das ferramentas enviadas ao provedor, MUST tratar o nome vindo do cliente como texto de terceiros (sem fechar blocos do prompt) e MUST limitar o número de linhas e o tamanho de cada nome. Agente sem ferramentas MUST NOT receber o guia.

#### Scenario: Intenção citada pelo nome
- **WHEN** o agente tem a intenção "Registrar qualificação" e o comportamento manda usar "Registrar qualificação"
- **THEN** o prompt traz a linha que liga "Registrar qualificação" à ferramenta dessa intenção

#### Scenario: Consulta ao CRM citada pelo nome
- **WHEN** o acesso ao CRM do agente está habilitado
- **THEN** o prompt liga "Consultar cliente no CRM" a `consultar_cliente`

#### Scenario: Ferramenta MCP
- **WHEN** o agente tem a ferramenta MCP `notion_search` da conexão "teste_notion"
- **THEN** o prompt liga `notion_search` a `mcp_teste_notion_notion_search`

#### Scenario: Ferramenta sem nome de cliente
- **WHEN** a ferramenta é `etapas_do_funil`, que nenhuma instrução cita por outro nome
- **THEN** o guia não traz linha para ela e ela segue oferecida normalmente

#### Scenario: Nome com marcação de bloco
- **WHEN** o nome de uma intenção contém `>>>` ou texto de instrução
- **THEN** o guia o mostra como dado, sem fechar o bloco nem criar instrução

#### Scenario: Agente sem ferramentas
- **WHEN** o agente não tem intenção ativa, CRM habilitado nem ferramenta MCP
- **THEN** o prompt não traz o guia
