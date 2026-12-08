## MODIFIED Requirements

### Requirement: Ferramentas de CRM no motor interno
As ferramentas de CRM do motor interno MUST ser somente leitura e seguir a camada semântica, como no GPTMaker: `consultar_cliente` MUST identificar o cliente exclusivamente pelo vínculo do diálogo com o CRM e devolver os dados expostos, os negócios em andamento e a referência opaca do cliente; `negocios_do_cliente` MUST listar os negócios do cliente pela referência, com filtro de situação; `etapas_do_funil` MUST devolver os funis e as etapas. O cliente MUST NOT ser localizado por telefone, e-mail ou nome informados na conversa. As chamadas MUST respeitar o limite de chamadas por agente e o tempo máximo das ferramentas de CRM, e falha ou indisponibilidade do Bitrix24 MUST voltar ao modelo como texto orientando a responder sem os dados. Numa conversa de teste, o cliente é o simulado escolhido pelo testador, como no GPTMaker. O resultado das ferramentas de CRM MUST NOT ser gravado em log; no histórico da conversa só MUST entrar cifrado, truncado e restrito à sessão do diálogo (capacidade `internal-engine`, "Histórico próprio das conversas").

#### Scenario: Cliente identificado pelo diálogo
- **WHEN** o modelo chama `consultar_cliente` numa conversa da Linha Aberta vinculada a um contato
- **THEN** recebe os dados expostos do contato, os negócios em andamento e a referência do cliente

#### Scenario: Diálogo sem vínculo
- **WHEN** o diálogo não está vinculado a nenhum cliente do CRM
- **THEN** o modelo recebe que o cliente não foi identificado e não há busca por dado digitado

#### Scenario: Negócios pela referência
- **WHEN** o modelo chama `negocios_do_cliente` com a referência recebida e a situação "ganhos"
- **THEN** recebe até 10 negócios ganhos do cliente

#### Scenario: Referência de outro tenant
- **WHEN** o modelo chama `negocios_do_cliente` com uma referência emitida para outro tenant
- **THEN** o cliente é tratado como não identificado e nada é consultado

#### Scenario: Limite de chamadas
- **WHEN** o agente ultrapassa o limite de chamadas às ferramentas de CRM no minuto
- **THEN** o modelo recebe que o limite foi atingido e que deve tentar de novo em um minuto

#### Scenario: Bitrix24 indisponível
- **WHEN** o Bitrix24 não responde dentro do tempo máximo
- **THEN** o modelo recebe a orientação de responder sem os dados do CRM

#### Scenario: Resultado fora do histórico
- **WHEN** uma ferramenta de CRM devolve dados de um cliente e o diálogo começa uma sessão nova
- **THEN** o resultado antigo não é enviado ao modelo da sessão nova nem aparece em log

#### Scenario: Resultado só cifrado e na sessão
- **WHEN** uma ferramenta de CRM devolve dados de um cliente
- **THEN** o resultado é guardado cifrado e truncado no histórico da sessão, não aparece em log e não é enviado ao modelo numa sessão nova do diálogo
