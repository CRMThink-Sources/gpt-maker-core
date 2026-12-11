# engine-mcp-connections Specification

## Purpose

Permite que o cliente cadastre, no portal, servidores MCP próprios no agente de motor interno e que o agente use as ferramentas deles durante a conversa, com a conexão feita pelo ThinkFlow (sem GPTMaker), isolamento por tenant e proteção contra uso indevido das chamadas de saída.

## ADDED Requirements

### Requirement: Cadastro de conexão MCP no agente de motor interno
O administrador MUST poder criar, editar, listar e remover conexões MCP de um agente de motor interno, informando nome, descrição, URL, tipo de conexão (SSE ou Streamable HTTP) e a autenticação (nenhuma, cabeçalhos ou OAuth). A criação MUST conectar ao servidor e listar as ferramentas antes de salvar como conectada; se não conectar, MUST NOT deixar conexão parcial e MUST informar o motivo em linguagem simples, sem URL, cabeçalho nem corpo de resposta. Os valores dos cabeçalhos MUST ser guardados cifrados e MUST NOT ser devolvidos, só os nomes. Na edição, cabeçalho sem valor MUST manter o atual. Agente de outro tenant MUST responder como não encontrado, e remover o agente MUST remover suas conexões.

#### Scenario: Servidor sem autenticação
- **WHEN** o administrador cadastra um servidor MCP acessível, sem autenticação, num agente de motor interno
- **THEN** a conexão é salva como conectada e as ferramentas do servidor aparecem na lista, todas inativas

#### Scenario: Servidor com cabeçalhos
- **WHEN** o administrador cadastra um servidor que exige o cabeçalho `Authorization`
- **THEN** a conexão é salva, o valor fica cifrado e a tela mostra apenas o nome do cabeçalho

#### Scenario: Servidor inacessível
- **WHEN** o servidor não responde ou recusa a conexão no cadastro
- **THEN** nada é salvo e o administrador recebe uma mensagem que orienta conferir a URL, o tipo e a autenticação

#### Scenario: Edição mantém o segredo
- **WHEN** o administrador edita o nome da conexão sem digitar de novo o valor do cabeçalho
- **THEN** a conexão continua usando o valor anterior

#### Scenario: Agente de outro tenant
- **WHEN** um administrador tenta cadastrar uma conexão num agente de outro tenant
- **THEN** o sistema responde que o agente não foi encontrado

#### Scenario: Agente removido
- **WHEN** o agente é removido
- **THEN** as conexões MCP dele e as autorizações e tokens ligados a elas deixam de existir

#### Scenario: Id da ferramenta
- **WHEN** o administrador ativa ou desativa uma ferramenta
- **THEN** ela é identificada pelo nome que o servidor lhe dá, único dentro da conexão

### Requirement: Destino da conexão
O sistema MUST aceitar apenas URL `https` (e `http` apenas em ambiente de desenvolvimento) e MUST recusar destino interno: endereço literal ou resolvido de rede privada, loopback, link-local, metadados de nuvem ou nome que resolva para eles. O endereço MUST ser conferido no momento de cada conexão e a conexão MUST ser feita no mesmo endereço conferido. Redirecionamento HTTP MUST NOT ser seguido para fora das mesmas regras.

#### Scenario: Endereço interno
- **WHEN** o administrador informa uma URL que aponta para a rede interna
- **THEN** o cadastro é recusado e nada é conectado

#### Scenario: Redirecionamento para endereço interno
- **WHEN** o servidor responde com redirecionamento para um endereço interno
- **THEN** o redirecionamento não é seguido e a chamada falha como indisponível

#### Scenario: Nome que passa a resolver para endereço interno
- **WHEN** o nome do servidor, aceito no cadastro, passa a resolver para um endereço interno e o agente tenta usar a ferramenta
- **THEN** a chamada não é feita e o modelo recebe que a ação não está disponível

### Requirement: Ferramentas ativas por conexão
Cada ferramenta do servidor MUST poder ser ativada ou desativada pelo administrador, e as ferramentas que surgirem ao sincronizar MUST ficar inativas até que ele as ative. Só ferramentas ativas de conexões conectadas MUST ser oferecidas ao modelo. A sincronização MUST reler as ferramentas do servidor e preservar a escolha do administrador para as que já existiam. Ferramenta que sumiu do servidor MUST sair da lista e deixar de ser oferecida.

#### Scenario: Ferramenta nova após sincronizar
- **WHEN** o servidor passa a expor uma ferramenta nova e o administrador sincroniza
- **THEN** a ferramenta aparece inativa e o modelo não a recebe

#### Scenario: Ferramenta desativada
- **WHEN** o administrador desativa uma ferramenta
- **THEN** na mensagem seguinte o modelo não a recebe e nenhuma chamada a ela é executada

#### Scenario: Conexão com erro
- **WHEN** a conexão está em erro ou aguardando autorização
- **THEN** nenhuma ferramenta dela é oferecida ao modelo

### Requirement: Limites das ferramentas
O sistema MUST limitar a 50 as ferramentas por conexão e a 100 as ativas por agente, cortar a descrição em 1 KB e deixar inativa e sinalizada a ferramenta cujo esquema de entrada passe de 8 KB.

#### Scenario: Servidor com ferramentas demais
- **WHEN** o servidor expõe mais de 50 ferramentas
- **THEN** só as 50 primeiras entram na lista e o administrador é avisado do corte

#### Scenario: Esquema muito grande
- **WHEN** o esquema de entrada de uma ferramenta passa de 8 KB
- **THEN** a ferramenta fica inativa e sinalizada, e não é oferecida ao modelo

### Requirement: Uso da ferramenta MCP pelo motor interno
O modelo MUST receber cada ferramenta MCP ativa com o nome, a descrição e o esquema de entrada do servidor, com nome único por agente. Ao chamá-la, o motor MUST executar a ferramenta no servidor da conexão do próprio agente e do tenant da conversa, e MUST devolver ao modelo o texto do resultado, truncado em um limite, indicando quando foi cortado. Só texto MUST ser devolvido ao modelo: blocos de texto, ou o conteúdo estruturado em JSON quando o resultado não tiver texto; imagens e outros tipos MUST ser omitidos com um aviso. A execução MUST respeitar um tempo máximo; ao estourar, o modelo MUST receber que a ação não está disponível agora. Argumentos que não cumprem o esquema MUST voltar ao modelo como erro de uso, sem chamar o servidor. Erro devolvido pela própria ferramenta MUST voltar ao modelo como texto curto, sem detalhe técnico.

#### Scenario: Chamada com sucesso
- **WHEN** o modelo chama uma ferramenta MCP ativa com argumentos válidos
- **THEN** o servidor do cliente executa a ferramenta e o modelo recebe o texto do resultado

#### Scenario: Resultado grande
- **WHEN** o resultado ultrapassa o limite
- **THEN** o modelo recebe o início do resultado com o aviso de que foi cortado

#### Scenario: Resultado sem texto
- **WHEN** a ferramenta devolve só uma imagem
- **THEN** o modelo recebe um aviso de que o conteúdo não é texto e foi omitido

#### Scenario: Conteúdo estruturado
- **WHEN** a ferramenta devolve só conteúdo estruturado, sem texto
- **THEN** o modelo recebe esse conteúdo em JSON

#### Scenario: Erro da ferramenta
- **WHEN** o servidor responde que a ferramenta falhou
- **THEN** o modelo recebe um texto curto de que a ação não foi concluída, sem a mensagem técnica do servidor

#### Scenario: Tempo esgotado
- **WHEN** o servidor não responde dentro do tempo máximo
- **THEN** o modelo recebe a orientação de pedir desculpas e dizer que a equipe vai dar continuidade, e a conversa segue

#### Scenario: Argumentos inválidos
- **WHEN** o modelo chama a ferramenta sem um campo obrigatório do esquema
- **THEN** o servidor não é chamado e o modelo recebe quais campos corrigir

#### Scenario: Conexão de outro agente
- **WHEN** o modelo cita o nome de uma ferramenta de uma conexão de outro agente ou tenant
- **THEN** nada é executado e o modelo recebe que a ferramenta não existe

### Requirement: Conversa de teste chama o MCP de verdade
Na conversa de teste do portal, as ferramentas MCP MUST ser executadas de fato no servidor do cliente, sem simulação, e a tela do teste MUST avisar que as ferramentas conectadas são executadas de verdade.

#### Scenario: Teste com ferramenta MCP
- **WHEN** o modelo chama uma ferramenta MCP durante o teste do agente
- **THEN** a ferramenta é executada no servidor do cliente e o resultado vai ao modelo e ao rastro do teste

#### Scenario: Aviso na tela
- **WHEN** o agente tem ao menos uma ferramenta MCP ativa e o testador abre o chat de teste
- **THEN** a tela informa que as ferramentas conectadas serão executadas de verdade

### Requirement: Segredos e conteúdo fora de log e do modelo
Cabeçalhos, tokens e a URL da conexão MUST NOT ir para log, métrica, mensagem de erro, registro de ferramenta nem para o modelo. O resultado das ferramentas MCP MUST NOT ser reaproveitado nas mensagens seguintes da conversa (como as ações do Bitrix24 e da API do cliente), e os argumentos e o retorno MUST aparecer apenas no rastro da resposta, cifrados e truncados.

#### Scenario: Falha com cabeçalho
- **WHEN** a conexão falha porque o servidor recusou o cabeçalho de autorização
- **THEN** o log técnico e a mensagem ao administrador não contêm o valor do cabeçalho nem a URL completa

### Requirement: Agente com espelho no GPTMaker
O agente com espelho no GPTMaker MUST continuar usando o caminho existente (conexão criada e invocada pelo GPTMaker). O ThinkFlow MUST NOT executar por conta própria as conexões desse agente.

#### Scenario: Agente do GPTMaker
- **WHEN** o administrador cadastra uma conexão MCP num agente com espelho no GPTMaker
- **THEN** o comportamento é o de antes, sem execução pelo motor interno

#### Scenario: OAuth em agente do GPTMaker
- **WHEN** o administrador tenta cadastrar uma conexão com OAuth num agente com espelho no GPTMaker
- **THEN** o cadastro é recusado com a mensagem de que ainda não é suportado nesse agente
