## MODIFIED Requirements

### Requirement: Criação de agente
O sistema MUST permitir que o tenant crie um agente informando nome, avatar, a função do agente (entre os templates de função publicados) e modelo de IA (entre os modelos disponíveis ao tenant, padrão do catálogo se omitido), criando o agente correspondente no workspace partner do GPTMaker e persistindo o vínculo `tenantId` ↔ `gptmakerAgentId`. O comportamento, o tipo (`SUPPORT`, `SALE`, `PERSONAL`), os dados da empresa (`jobName`, `jobDescription`) e os settings derivados MUST vir da compilação da função (spec agent-function-configuration), não de campos livres do formulário de criação; o tom de comunicação (`FORMAL`, `NORMAL`, `RELAXED`) vem do bloco comum do formulário da função. O agente MUST ser criado no GPTMaker só na primeira publicação, com o resultado compilado.

#### Scenario: Criação com sucesso
- **WHEN** um administrador do tenant escolhe a função, preenche o formulário válido, confirma a prévia e o tenant está abaixo do limite de agentes
- **THEN** o sistema registra a criação em andamento, cria o agente no GPTMaker com o nome dado pelo cliente e o comportamento compilado, aplica o modelo via `prefferModel` e os settings derivados, cria os treinamentos e intenções gerenciados, persiste o registro local com status `ACTIVE` e a versão do template, configura os webhooks do agente apontando para o backend e retorna o agente criado

#### Scenario: Função inexistente ou sem versão publicada
- **WHEN** o formulário de criação informa uma função que não tem template publicado
- **THEN** o sistema recusa com erro de validação sem chamar o GPTMaker

#### Scenario: Modelo não permitido
- **WHEN** o formulário informa modelo inativo ou que o tenant não pode usar (modelo interno sem a liberação do portal ou com o motor próprio desligado)
- **THEN** o sistema recusa com erro `MODEL_NOT_ALLOWED` sem chamar o GPTMaker

#### Scenario: Modelo de outro plano
- **WHEN** o formulário informa um modelo ativo e atribuível, qualquer que seja o plano do tenant
- **THEN** o sistema aceita o modelo

#### Scenario: Limite de agentes atingido
- **WHEN** o tenant já possui 5 agentes não removidos (ativos ou inativos)
- **THEN** o sistema recusa a criação com erro de negócio `TENANT_AGENT_LIMIT` sem chamar o GPTMaker

#### Scenario: Falha no GPTMaker
- **WHEN** o GPTMaker retorna erro ou não responde na criação
- **THEN** o sistema não persiste agente ativo, registra o erro com identificador de rastreio e retorna mensagem de falha recuperável ao usuário
