# agent-chats Specification

## Purpose
Permite ao cliente, no portal, abrir as conversas que o agente de motor interno atendeu e ver, em cada resposta do agente, quais treinamentos foram usados e quais ações ele executou com o retorno da API, como no menu Chats do GPTMaker.

## Requirements

### Requirement: Lista de conversas do agente
O portal MUST oferecer, para um agente de motor interno do tenant da sessão, a lista paginada de conversas reais atendidas, da mais recente para a mais antiga. Cada item MUST mostrar o nome do contato (quando conhecido), o identificador do diálogo, a data da última mensagem e o número de mensagens, sem exibir texto de mensagens. A lista MUST NOT incluir conversas do chat de teste. Para agente do motor GPTMaker, o portal MUST informar que as conversas desse agente são consultadas no GPTMaker, em vez de exibir uma lista vazia. Agente de outro tenant, inexistente ou removido MUST responder como não encontrado.

#### Scenario: Abrir a lista
- **WHEN** um usuário do portal abre as conversas de um agente interno que atendeu diálogos
- **THEN** vê os diálogos com identificador, data da última mensagem e número de mensagens

#### Scenario: Agente sem conversas
- **WHEN** o agente ainda não atendeu nenhuma conversa ou todas passaram da retenção
- **THEN** a lista aparece vazia, com o prazo de guarda informado, e não como erro

#### Scenario: Agente do GPTMaker
- **WHEN** o usuário abre as conversas de um agente do motor GPTMaker
- **THEN** o portal informa que essas conversas são consultadas no GPTMaker

#### Scenario: Agente de outro tenant
- **WHEN** a lista é pedida com um agente que não pertence ao tenant da sessão
- **THEN** a resposta é "não encontrado" e nenhum dado é exposto

### Requirement: Nome do contato da conversa
O sistema MUST guardar o nome do contato informado pelo Bitrix24 a cada resposta que o motor interno entregar numa conversa real, mantendo o mais recente, e MUST exibi-lo na lista e no cabeçalho do diálogo. O nome MUST ser gravado cifrado, MUST NOT aparecer em logs nem métricas e MUST pertencer ao tenant e ao diálogo. Conversa sem nome conhecido MUST aparecer só com o identificador do diálogo. O nome MUST NOT ser guardado para o chat de teste. Quando a retenção apagar a última mensagem de um diálogo, o nome desse diálogo MUST ser apagado também.

#### Scenario: Nome na lista
- **WHEN** o Bitrix24 informa o nome do contato numa mensagem que o agente responde
- **THEN** a lista e o cabeçalho do diálogo mostram esse nome

#### Scenario: Nome atualizado
- **WHEN** o contato aparece com outro nome numa mensagem posterior do mesmo diálogo
- **THEN** a lista passa a mostrar o nome mais recente

#### Scenario: Sem nome conhecido
- **WHEN** nenhuma mensagem do diálogo trouxe o nome do contato
- **THEN** o item aparece só com o identificador do diálogo

#### Scenario: Retenção
- **WHEN** a retenção apaga a última mensagem de um diálogo
- **THEN** o nome do contato desse diálogo também é apagado

#### Scenario: Conteúdo protegido
- **WHEN** o nome é gravado e as operações são registradas em log
- **THEN** o nome fica cifrado no armazenamento e não aparece no log

### Requirement: Mensagens da conversa
Ao abrir um diálogo, o portal MUST mostrar as mensagens do cliente e as respostas do agente em ordem cronológica, paginadas. Resultados de ferramenta guardados no histórico para o modelo MUST NOT aparecer como mensagens da conversa. O texto MUST vir do histórico cifrado e MUST ser entregue apenas ao usuário do tenant dono do diálogo. Um diálogo inexistente, apagado pela retenção ou de outro tenant MUST responder como não encontrado.

#### Scenario: Ler a conversa
- **WHEN** o usuário abre um diálogo
- **THEN** vê as mensagens do cliente e as respostas do agente em ordem, sem os resultados internos de ferramenta

#### Scenario: Diálogo de outro tenant
- **WHEN** o usuário pede um diálogo cujo identificador pertence a outro tenant
- **THEN** a resposta é "não encontrado"

### Requirement: Janela do rastro em cada resposta do agente
Cada resposta do agente na conversa MUST ter uma ação que abre uma janela com o rastro dessa resposta: a lista de treinamentos usados e a lista de ações executadas. Cada treinamento MUST mostrar o nome do treinamento, a proximidade com a pergunta e o trecho usado; um treinamento que já foi apagado MUST aparecer como removido, sem perder o trecho gravado. Cada ação MUST mostrar o nome da ferramenta, a origem, o resultado, a duração, os argumentos enviados e o retorno recebido, indicando quando o texto foi truncado. Quando a resposta não tem rastro, a janela MUST explicar que ela é anterior ao recurso ou já passou da retenção. Quando o rastro existe e está vazio, a janela MUST dizer que a resposta não usou treinamento nem ação.

#### Scenario: Ver o que fundamentou a resposta
- **WHEN** o usuário abre a janela de uma resposta que usou dois treinamentos
- **THEN** vê o nome de cada treinamento, a proximidade e o trecho usado

#### Scenario: Ver a ação e o retorno
- **WHEN** o usuário abre a janela de uma resposta em que o agente registrou a qualificação no Bitrix24
- **THEN** vê a ferramenta, a origem Bitrix24, o resultado, a duração, os argumentos e o retorno, inclusive o identificador do comentário criado

#### Scenario: Ação que falhou
- **WHEN** a ferramenta da resposta terminou em falha
- **THEN** a janela mostra o resultado de falha e o texto que voltou ao agente

#### Scenario: Treinamento apagado depois
- **WHEN** um treinamento usado numa resposta foi apagado depois
- **THEN** a janela o mostra como removido e ainda exibe o trecho que foi usado

#### Scenario: Resposta anterior ao recurso
- **WHEN** a janela é aberta numa resposta sem rastro
- **THEN** ela informa que a resposta é anterior ao recurso ou já passou da retenção, em vez de dizer que nada foi usado

#### Scenario: Resposta sem treinamento nem ação
- **WHEN** a janela é aberta numa resposta com rastro vazio
- **THEN** ela informa que a resposta não usou treinamento nem ação

### Requirement: Acesso às conversas no portal
O portal MUST exigir sessão do app válida e a permissão de gestão do app (administrador do portal ou usuário autorizado a gerenciar), pois as conversas trazem dados do cliente final. Usuário sem essa permissão MUST NOT ver a lista, as mensagens nem o rastro. A consulta MUST NOT oferecer ação que altere conversas, mensagens ou rastros. A consulta de conversas pelo próprio cliente NÃO gera auditoria do backoffice.

#### Scenario: Somente leitura
- **WHEN** o usuário abre a lista, uma conversa ou a janela de uma resposta
- **THEN** nenhuma ação de edição, exclusão ou reenvio é oferecida

#### Scenario: Sem sessão válida
- **WHEN** a lista é pedida sem sessão do app válida
- **THEN** a resposta é de não autorizado e nenhum dado é exposto

#### Scenario: Usuário sem permissão de gestão
- **WHEN** um usuário do portal sem permissão de gestão pede a lista ou uma conversa
- **THEN** a resposta é de acesso negado e nenhum dado é exposto
