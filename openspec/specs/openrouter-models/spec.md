# openrouter-models Specification

## Purpose

Permite ao operador do backoffice cadastrar modelos de IA internos a partir do catálogo do OpenRouter, ver o preço por token e uma sugestão de créditos por resposta, e liberar cada modelo só para os portais escolhidos, sem afetar os agentes que rodam no GPTMaker.

## Requirements

### Requirement: Listar o catálogo do OpenRouter
O sistema MUST oferecer ao operador do backoffice a lista de modelos que o OpenRouter disponibiliza, com, para cada um: identificador, nome, preço por token de entrada, preço por token de saída e tamanho de contexto. Os preços MUST ser exibidos de forma legível (por milhão de tokens) e modelos sem preço informado ou com preço inválido MUST ser sinalizados como indisponíveis para cadastro. A lista MUST poder ser pesquisada por nome ou identificador. Se o OpenRouter estiver indisponível, o sistema MUST exibir a última lista obtida, indicando que pode estar desatualizada; sem nenhuma lista anterior, MUST informar a indisponibilidade sem impedir o uso do resto da tela de modelos.

#### Scenario: Listar e pesquisar
- **WHEN** o operador abre o cadastro de modelo interno e digita parte do nome de um modelo
- **THEN** a lista mostra apenas os modelos correspondentes, cada um com preço de entrada, preço de saída e contexto

#### Scenario: Modelo sem preço
- **WHEN** o OpenRouter devolve um modelo sem preço ou com preço inválido
- **THEN** o modelo aparece sinalizado como indisponível e não pode ser selecionado para cadastro

#### Scenario: OpenRouter fora do ar com lista anterior
- **WHEN** o OpenRouter não responde e já existe uma lista obtida antes
- **THEN** a tela mostra essa lista com o aviso de que pode estar desatualizada

#### Scenario: OpenRouter fora do ar sem lista anterior
- **WHEN** o OpenRouter não responde e não há lista anterior
- **THEN** o cadastro de modelo interno informa que o catálogo está indisponível e o restante da tela de modelos continua funcionando

### Requirement: Sugerir créditos por resposta
Ao selecionar um modelo do OpenRouter, o sistema MUST sugerir um valor de créditos por resposta calculado como `max(1, arredondar_para_cima((tokensEntrada × preçoEntrada + tokensSaída × preçoSaída) × câmbio × (1 + margem) ÷ valorDoCrédito))`, usando as configurações de preços vigentes. O sistema MUST exibir a conta aberta (tokens médios, preços, câmbio, margem, valor do crédito e resultado) e MUST NOT exigir que o operador use o valor sugerido: o operador MAY informar outro valor inteiro positivo, que passa a ser o custo fixo por resposta do modelo.

#### Scenario: Sugestão com a conta aberta
- **WHEN** o operador seleciona um modelo com entrada a US$ 0,40 por milhão e saída a US$ 1,60 por milhão, com 3.000 tokens de entrada, 500 de saída, câmbio 5,50, margem 100% e crédito a R$ 0,0788
- **THEN** a tela mostra o custo estimado por resposta, cada termo da conta e a sugestão de 1 crédito

#### Scenario: Valor mínimo
- **WHEN** o cálculo resulta em menos de 1 crédito
- **THEN** a sugestão exibida é 1

#### Scenario: Operador ajusta o valor
- **WHEN** o operador troca o valor sugerido por outro inteiro positivo e salva
- **THEN** o modelo é cadastrado com o valor informado, e não com o sugerido

#### Scenario: Valor inválido
- **WHEN** o operador informa zero, negativo ou não inteiro
- **THEN** o sistema recusa o cadastro e indica o problema

### Requirement: Configurar os parâmetros de preço
O sistema MUST permitir ao operador consultar e alterar os parâmetros usados na sugestão: valor de 1 crédito em reais (padrão R$ 0,0788, correspondente ao plano mais barato, R$ 197 por 2.500 créditos), câmbio USD→BRL, margem percentual, tokens médios de entrada (padrão 3.000) e de saída (padrão 500). Todos MUST ser positivos (a margem MAY ser zero). A alteração MUST valer para as sugestões seguintes e MUST NOT alterar o custo de modelos já cadastrados. O sistema MUST registrar quem alterou e quando. O câmbio MUST ser informado manualmente e exibir a data da última alteração.

#### Scenario: Alterar o câmbio
- **WHEN** o operador atualiza o câmbio e salva
- **THEN** as sugestões calculadas a partir daí usam o novo câmbio e a tela mostra a data e o autor da alteração

#### Scenario: Modelos existentes não mudam
- **WHEN** o operador altera a margem
- **THEN** o custo em créditos de modelos já cadastrados permanece o mesmo

#### Scenario: Parâmetro inválido
- **WHEN** o operador informa câmbio zero ou margem negativa
- **THEN** o sistema recusa e mantém os valores anteriores

### Requirement: Cadastrar modelo interno
O sistema MUST permitir cadastrar como modelo interno um modelo do catálogo do OpenRouter, informando o nome de exibição e o custo em créditos por resposta. O cadastro MUST gravar, a partir do catálogo obtido pelo servidor (e não do que a tela enviou), o identificador do OpenRouter, os preços por token e o tamanho de contexto vigentes naquele momento, junto com a data. Um modelo interno MUST ser distinguível dos modelos do GPTMaker na listagem do backoffice. O mesmo modelo do OpenRouter MUST NOT ser cadastrado duas vezes entre os não removidos. Os modelos existentes do GPTMaker MUST continuar funcionando sem alteração.

#### Scenario: Cadastrar
- **WHEN** o operador seleciona um modelo, confirma nome e créditos e salva
- **THEN** o modelo aparece na listagem com o selo "Interno", o custo definido e os preços gravados na data do cadastro

#### Scenario: Preço enviado pela tela é ignorado
- **WHEN** a requisição de cadastro traz preços diferentes dos do catálogo
- **THEN** o sistema grava os preços do catálogo obtido pelo servidor

#### Scenario: Modelo duplicado
- **WHEN** o operador tenta cadastrar um modelo do OpenRouter que já está cadastrado e não foi removido
- **THEN** o sistema recusa e informa que o modelo já existe

#### Scenario: Modelo inexistente no catálogo
- **WHEN** o identificador enviado não existe no catálogo do OpenRouter
- **THEN** o sistema recusa o cadastro

#### Scenario: Modelos do GPTMaker
- **WHEN** a funcionalidade entra em produção
- **THEN** todos os modelos já cadastrados continuam como modelos do GPTMaker, com o mesmo comportamento

### Requirement: Avisar divergência de preço
O sistema MUST comparar o preço gravado de cada modelo interno com o preço atual do catálogo e MUST sinalizar na listagem os que divergem, mostrando o preço gravado, o atual e a sugestão de créditos recalculada. O custo em créditos e os preços gravados MUST NOT mudar sem uma ação do operador. Se o catálogo não estiver disponível, o sistema MUST NOT sinalizar divergência.

#### Scenario: Preço subiu no OpenRouter
- **WHEN** o OpenRouter passa a cobrar mais por um modelo cadastrado
- **THEN** a listagem mostra o aviso de divergência com os dois preços e a nova sugestão, e o custo do modelo permanece o mesmo

#### Scenario: Operador reajusta
- **WHEN** o operador altera o custo do modelo divergente e confirma a atualização do preço gravado
- **THEN** o aviso desaparece, o histórico de custo registra a mudança e a data do preço gravado é atualizada

#### Scenario: Catálogo indisponível
- **WHEN** o catálogo não pôde ser obtido
- **THEN** nenhum modelo aparece como divergente

### Requirement: Liberar modelo interno por portal
O sistema MUST permitir restringir um modelo interno a uma lista de portais (tenants) escolhida pelo operador. Com a restrição ligada, apenas os portais da lista MUST ter acesso ao modelo; com a restrição desligada, o acesso MUST seguir apenas a regra de planos. O acesso por portal MUST valer além da regra de planos: o portal precisa estar na lista (se houver restrição) e o plano dele precisa permitir o modelo. Alterações da lista e da restrição MUST ser registradas na auditoria do backoffice com autor e data. Remover um portal da lista MUST NOT apagar dados do portal.

#### Scenario: Restringir a portais
- **WHEN** o operador liga a restrição e seleciona dois portais
- **THEN** apenas esses dois portais têm acesso ao modelo; os demais não

#### Scenario: Portal na lista com plano que não permite
- **WHEN** um portal está na lista, mas o plano dele não permite o modelo
- **THEN** o portal não tem acesso ao modelo

#### Scenario: Abrir para todos
- **WHEN** o operador desliga a restrição
- **THEN** o acesso passa a depender só dos planos, e a lista de portais é preservada caso a restrição seja religada

#### Scenario: Registro de auditoria
- **WHEN** o operador altera a lista de portais
- **THEN** a auditoria registra quem alterou, quando e quais portais entraram e saíram

### Requirement: Impedir uso de modelo interno por agentes antes do motor
Enquanto o motor próprio de execução estiver desligado (chave de ambiente), o sistema MUST NOT exibir modelos internos em nenhuma listagem do portal do cliente, MUST recusar atribuir um modelo interno a qualquer agente (na criação, na edição ou por migração de modelo removido) e MUST NOT enviar o identificador de um modelo interno ao GPTMaker. Com o motor ligado, um modelo interno MUST poder ser atribuído a agente e listado ao portal apenas para tenants que o plano e a liberação por portal permitem. Em qualquer situação, um modelo interno MUST NOT ser enviado ao GPTMaker como modelo de um agente, MUST NOT ser definido como modelo padrão e MUST NOT ser escolhido como substituto na remoção de outro modelo. A exclusão de um modelo interno MUST NOT migrar agentes para outro modelo interno.

#### Scenario: Portal não vê o modelo
- **WHEN** o motor está desligado e um cliente abre a seleção de modelo do agente, mesmo estando na lista de um modelo interno
- **THEN** o modelo interno não aparece

#### Scenario: Atribuição recusada
- **WHEN** o motor está desligado e uma requisição tenta definir um modelo interno em um agente
- **THEN** o sistema recusa com erro claro e o agente permanece com o modelo anterior

#### Scenario: Atribuição com o motor ligado
- **WHEN** o motor está ligado e um tenant com acesso ao modelo interno o define em um agente
- **THEN** o sistema aceita e o agente passa a responder pelo motor próprio

#### Scenario: Tenant sem acesso com o motor ligado
- **WHEN** o motor está ligado e um tenant sem acesso a um modelo interno restrito tenta atribuí-lo
- **THEN** o sistema recusa sem revelar que o modelo existe

#### Scenario: Sincronização com o GPTMaker
- **WHEN** qualquer agente é criado ou atualizado no GPTMaker
- **THEN** o modelo enviado é sempre um modelo do GPTMaker

#### Scenario: Padrão
- **WHEN** o operador tenta marcar um modelo interno como padrão
- **THEN** o sistema recusa

#### Scenario: Substituto
- **WHEN** o operador remove um modelo e escolhe um modelo interno como substituto
- **THEN** o sistema recusa

### Requirement: Restringir o acesso ao operador autenticado
Todas as operações de catálogo do OpenRouter, parâmetros de preço, cadastro de modelo interno e liberação por portal MUST exigir sessão de operador do backoffice. Chamadas sem sessão válida MUST ser recusadas e MUST NOT revelar a existência de modelos restritos.

#### Scenario: Sem sessão
- **WHEN** uma requisição sem sessão de operador pede o catálogo ou a lista de portais liberados
- **THEN** o sistema recusa com erro de autenticação

### Requirement: Mostrar as capacidades do modelo no catálogo
O sistema MUST exibir, para cada modelo do catálogo do OpenRouter, o que ele suporta, a partir do que o OpenRouter informa: se aceita ferramentas (chamada de funções), se tem raciocínio, se aceita resposta estruturada e as modalidades de entrada e de saída (texto, imagem, arquivo, áudio). As capacidades MUST aparecer como selos legíveis em português na lista do cadastro e MUST poder filtrar a busca (ex.: só modelos com ferramentas). Quando o OpenRouter não informa as capacidades de um modelo, o sistema MUST exibir "Capacidades não informadas" e MUST NOT tratá-lo como sem ferramentas.

#### Scenario: Modelo com ferramentas
- **WHEN** o OpenRouter informa que o modelo suporta `tools` e `reasoning`
- **THEN** a lista do cadastro mostra os selos "Ferramentas" e "Raciocínio" naquele modelo

#### Scenario: Filtrar por ferramentas
- **WHEN** o operador filtra a busca por modelos com ferramentas
- **THEN** a lista mostra apenas modelos que informam suporte a ferramentas

#### Scenario: Capacidades não informadas
- **WHEN** o OpenRouter devolve um modelo sem a lista de parâmetros suportados
- **THEN** o modelo aparece com "Capacidades não informadas" e continua selecionável

### Requirement: Gravar as capacidades no cadastro
O cadastro de modelo interno MUST gravar as capacidades vigentes no catálogo obtido pelo servidor (e não as que a tela enviou), junto com a data, da mesma forma que o preço. A listagem de modelos do backoffice MUST mostrar as capacidades gravadas de cada modelo interno. Modelos do GPTMaker MUST permanecer sem capacidades registradas e MUST NOT exibir selos de capacidade. Modelos internos cadastrados antes desta mudança MUST ficar com capacidades desconhecidas até a atualização.

#### Scenario: Cadastrar grava as capacidades
- **WHEN** o operador cadastra um modelo que o catálogo informa com suporte a ferramentas
- **THEN** o modelo é gravado como suportando ferramentas, com a data da foto, e a listagem mostra o selo "Ferramentas"

#### Scenario: Capacidades enviadas pela tela são ignoradas
- **WHEN** a requisição de cadastro traz capacidades diferentes das do catálogo
- **THEN** o sistema grava as do catálogo obtido pelo servidor

#### Scenario: Modelo do GPTMaker
- **WHEN** o operador abre a listagem de modelos
- **THEN** os modelos do GPTMaker aparecem sem selos de capacidade

#### Scenario: Modelo anterior à mudança
- **WHEN** a mudança entra em produção com modelos internos já cadastrados
- **THEN** esses modelos ficam com capacidades desconhecidas e nenhum agente é bloqueado ou avisado por causa deles

### Requirement: Atualizar e avisar divergência de capacidades
A ação de atualizar o preço gravado de um modelo interno MUST atualizar também as capacidades gravadas, a partir do catálogo atual. A listagem MUST sinalizar o modelo cujas capacidades gravadas diferem das do catálogo atual, mostrando o que mudou, e MUST sinalizar com destaque quando o modelo deixou de suportar ferramentas. As capacidades gravadas MUST NOT mudar sem uma ação do operador. Se o catálogo não estiver disponível, o sistema MUST NOT sinalizar divergência.

#### Scenario: Capacidade removida no OpenRouter
- **WHEN** o OpenRouter deixa de informar suporte a ferramentas para um modelo cadastrado
- **THEN** a listagem mostra o aviso de divergência destacando a perda de ferramentas, e o modelo gravado continua como suportando ferramentas

#### Scenario: Operador atualiza
- **WHEN** o operador confirma a atualização do preço gravado de um modelo divergente
- **THEN** as capacidades gravadas passam a ser as do catálogo atual, o aviso desaparece e a data da foto é atualizada

#### Scenario: Primeira atualização de modelo antigo
- **WHEN** o operador atualiza um modelo cadastrado antes desta mudança
- **THEN** o modelo passa a ter as capacidades do catálogo atual

#### Scenario: Catálogo indisponível
- **WHEN** o catálogo não pôde ser obtido
- **THEN** nenhum modelo aparece com divergência de capacidades
