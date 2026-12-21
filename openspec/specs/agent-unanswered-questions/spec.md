# agent-unanswered-questions Specification

## Purpose

Registra as perguntas de clientes que o agente de motor interno não soube responder e as mostra numa aba do agente, para que o cliente do portal preencha a base de conhecimento criando treinamentos a partir delas.

## Requirements

### Requirement: Registro da lacuna pelo modelo
Quando o modelo do motor interno, numa conversa real, não puder responder a pergunta do cliente pela base de conhecimento nem pelas instruções e seguir a instrução de falta de conhecimento do agente, ele MUST poder registrar uma **lacuna** chamando a ferramenta `registrar_lacuna` com a pergunta do cliente escrita de forma que se entenda sem o resto da conversa. A lacuna MUST guardar o tenant, o agente, o diálogo, a mensagem do agente em que foi registrada, a pergunta, o motivo, o estado `PENDENTE` e a data. A pergunta MUST ter de 3 a 500 caracteres; uma chamada com pergunta fora desse intervalo MUST voltar ao modelo como erro de argumento, sem gravar nada. O registro MUST NOT gerar débito de créditos nem mudar a resposta entregue ao cliente.

#### Scenario: Agente admite que não sabe
- **WHEN** o cliente pergunta "Vocês entregam em Manaus?", a base não tem o assunto e o modelo chama `registrar_lacuna` com essa pergunta
- **THEN** a lacuna fica gravada como `PENDENTE`, ligada ao agente, ao diálogo e à resposta, e o cliente recebe a resposta normalmente

#### Scenario: Pergunta fora do tamanho
- **WHEN** o modelo chama `registrar_lacuna` com a pergunta vazia ou com mais de 500 caracteres
- **THEN** nenhuma lacuna é gravada e o modelo recebe a indicação de corrigir o argumento

#### Scenario: Sem débito
- **WHEN** uma lacuna é registrada
- **THEN** nenhum lançamento é feito no extrato de créditos por causa do registro

### Requirement: Sem lacuna duplicada na mesma conversa
O sistema MUST NOT criar uma segunda lacuna para a mesma pergunta no mesmo diálogo: perguntas iguais, ignorando maiúsculas, acentos, pontuação e espaços extras, MUST reaproveitar a lacuna existente do diálogo, qualquer que seja o estado dela. Perguntas parecidas em diálogos diferentes MUST virar lacunas separadas: esta versão não agrupa perguntas.

#### Scenario: Cliente repete a pergunta
- **WHEN** o cliente pergunta "Vocês entregam em Manaus?" duas vezes no mesmo diálogo e o modelo registra a lacuna nas duas respostas
- **THEN** existe uma única lacuna dessa pergunta no diálogo

#### Scenario: Mesma pergunta em outra conversa
- **WHEN** outro cliente faz a mesma pergunta em outro diálogo
- **THEN** uma nova lacuna é criada para esse diálogo

#### Scenario: Lacuna já resolvida
- **WHEN** a lacuna do diálogo está `RESOLVIDA` e o modelo registra a mesma pergunta de novo no mesmo diálogo
- **THEN** o estado continua `RESOLVIDA` e nenhuma lacuna nova é criada

### Requirement: Motivo da lacuna
Cada lacuna MUST trazer o motivo, calculado pelo sistema a partir do resultado da busca na base daquela resposta, e não declarado pelo modelo: `SEM_CONTEUDO` quando a busca não trouxe nenhum trecho utilizável (base sem conteúdo indexado, nenhum trecho dentro do limite de proximidade, falha da busca ou mensagem sem texto) e `BUSCA_FRACA` quando a busca trouxe trechos e o modelo, ainda assim, registrou a lacuna. A lista MUST mostrar o motivo como um selo na linha.

#### Scenario: Busca sem trechos
- **WHEN** a busca da resposta não encontrou trecho dentro do limite e o modelo registra a lacuna
- **THEN** o motivo gravado é `SEM_CONTEUDO`

#### Scenario: Busca com trechos que não bastaram
- **WHEN** a busca trouxe trechos para a resposta e o modelo registra a lacuna
- **THEN** o motivo gravado é `BUSCA_FRACA`

### Requirement: Só conversa real do motor interno
O sistema MUST registrar lacunas apenas em conversas reais atendidas pelo motor interno. O chat de teste do agente MUST NOT gravar lacuna (a ferramenta responde ao modelo como concluída, sem gravar). Agentes do motor do GPTMaker MUST NOT ter lacunas, aba nem ferramenta.

#### Scenario: Chat de teste
- **WHEN** o modelo chama `registrar_lacuna` durante o chat de teste
- **THEN** nenhuma lacuna é gravada e a conversa de teste segue normalmente

#### Scenario: Agente do GPTMaker
- **WHEN** o cliente abre um agente de motor do GPTMaker
- **THEN** a aba Lacunas não aparece e a rota de lacunas do agente responde 404

### Requirement: Proteção e retenção da pergunta
A pergunta da lacuna é texto de cliente final e MUST ser gravada cifrada em repouso, MUST NOT aparecer em logs, métricas nem mensagens de erro e MUST pertencer ao tenant, ao agente e ao diálogo da resposta. Toda leitura e escrita de lacuna MUST filtrar pelo tenant. A lacuna MUST ser apagada no mesmo prazo de retenção do histórico de conversa, qualquer que seja o estado, e a auditoria e as métricas MUST guardar só ids e contagens, nunca o texto. A gravação da lacuna MUST acontecer depois de a resposta do agente ser salva (a lacuna aponta para ela) e MUST NOT atrasar nem derrubar a resposta ao cliente: se a gravação falhar, o problema vai para o log técnico sem o conteúdo e a gravação não é repetida em laço (a lacuna daquela resposta se perde).

#### Scenario: Pergunta cifrada
- **WHEN** uma lacuna é gravada
- **THEN** o texto da pergunta fica cifrado no banco e não aparece em nenhum log

#### Scenario: Retenção
- **WHEN** a lacuna passa do prazo de retenção do histórico
- **THEN** o job de retenção das lacunas a apaga, ainda que esteja `PENDENTE`, `RESOLVIDA` ou `IGNORADA`

#### Scenario: Falha ao gravar
- **WHEN** o banco recusa a gravação da lacuna depois de a resposta ser salva
- **THEN** o cliente já recebeu a resposta normalmente, o motor registra o problema no log sem o texto e não tenta gravar de novo

### Requirement: Aba Lacunas do agente
O portal MUST oferecer, para um agente de motor interno do tenant da sessão, a aba **Lacunas**, depois de Conversas, com um contador das lacunas `PENDENTE`. A aba MUST listar as lacunas da mais recente para a mais antiga, paginadas, cada uma numa linha de cartão com a pergunta, o selo do motivo, a data da última ocorrência e a ação "Ver conversa" (que abre o diálogo de origem em Conversas, quando ele ainda existe). A lista MUST abrir filtrada por `PENDENTE` e MUST permitir trocar o filtro para `RESOLVIDA`, `IGNORADA` ou todas, e buscar por trecho da pergunta. O portal MUST exigir sessão do app válida com a permissão de gestão; quem não a tem MUST NOT ver a aba nem receber a lista. Um agente de outro tenant MUST responder 404.

#### Scenario: Lista de pendentes
- **WHEN** o administrador abre a aba Lacunas de um agente com três lacunas pendentes
- **THEN** a lista mostra as três, da mais recente para a mais antiga, e o contador da aba mostra 3

#### Scenario: Busca
- **WHEN** o administrador digita "manaus" na busca
- **THEN** só aparecem as lacunas cuja pergunta contém "manaus", ignorando maiúsculas e acentos

#### Scenario: Lista vazia
- **WHEN** o agente não tem lacuna pendente
- **THEN** a aba mostra um estado vazio dizendo que o agente não deixou pergunta sem resposta

#### Scenario: Sem permissão de gestão
- **WHEN** um usuário sem permissão de gestão tenta abrir a lista de lacunas
- **THEN** a requisição é recusada e a aba não é mostrada

#### Scenario: Agente de outro tenant
- **WHEN** um administrador pede as lacunas de um agente de outro tenant
- **THEN** a resposta é 404

### Requirement: Ignorar e reabrir lacuna
O administrador MUST poder marcar uma lacuna como `IGNORADA`, que sai da lista de pendentes e do contador, e MUST poder reabri-la, voltando a `PENDENTE`. Marcar uma lacuna `RESOLVIDA` como ignorada MUST NOT ser possível.

#### Scenario: Ignorar
- **WHEN** o administrador clica em "Ignorar" numa lacuna pendente
- **THEN** ela passa a `IGNORADA`, some de "Pendentes" e o contador diminui

#### Scenario: Reabrir
- **WHEN** o administrador reabre uma lacuna ignorada
- **THEN** ela volta a `PENDENTE`

### Requirement: Criar treinamento a partir da lacuna
A ação "Criar treinamento" MUST abrir o modal de treinamento de texto já com a pergunta da lacuna visível como contexto, sem preenchê-la como conteúdo do treinamento. O treinamento MUST ser criado pelas mesmas regras e limites de um treinamento criado na aba Treinamentos (inclusive etiquetas, imagem e limite do plano). Depois que o treinamento é criado, o portal MUST pedir ao sistema que resolva a lacuna, e o sistema MUST marcá-la como `RESOLVIDA` ligada ao treinamento, conferindo que o treinamento é de texto e pertence ao mesmo tenant e agente da lacuna. Se a criação do treinamento falhar, a lacuna MUST continuar `PENDENTE` e a tela mostrar o erro. Se só a resolução da lacuna falhar, a tela MUST avisar que o treinamento foi criado e oferecer tentar resolver de novo, sem criar outro. A lacuna `RESOLVIDA` MUST mostrar o selo "Resolvida" e o atalho "Ver treinamento"; se o treinamento for removido depois, a lacuna MUST continuar `RESOLVIDA` sem o atalho.

#### Scenario: Preencher a lacuna
- **WHEN** o administrador clica em "Criar treinamento" na lacuna "Vocês entregam em Manaus?", escreve o texto e salva
- **THEN** o treinamento de texto é criado no agente, a lacuna fica `RESOLVIDA` ligada a ele e some de "Pendentes"

#### Scenario: Limite de treinamentos do plano
- **WHEN** o plano não permite mais treinamentos e o administrador tenta salvar
- **THEN** o treinamento não é criado, a lacuna continua `PENDENTE` e a tela mostra o motivo

#### Scenario: Treinamento removido depois
- **WHEN** o administrador remove o treinamento ligado a uma lacuna resolvida
- **THEN** a lacuna continua `RESOLVIDA` e o atalho "Ver treinamento" deixa de aparecer

#### Scenario: Falha só ao resolver
- **WHEN** o treinamento é criado e a chamada que resolve a lacuna falha
- **THEN** a tela avisa que o treinamento foi criado e oferece "Tentar de novo", que só resolve a lacuna

#### Scenario: Treinamento de outro agente
- **WHEN** alguém pede para resolver uma lacuna com o id de um treinamento de outro agente ou de outro tenant
- **THEN** a resposta é 404 e a lacuna continua como estava

#### Scenario: Lacuna de outro agente
- **WHEN** alguém tenta resolver ou ignorar uma lacuna usando o id de outro agente do mesmo tenant
- **THEN** a resposta é 404 e nada muda
