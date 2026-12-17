# agent-knowledge-base Specification

## Purpose

Dá ao agente de motor interno uma base de conhecimento própria: os textos de treinamento são indexados e consultados a cada mensagem, para o agente responder com o que o cliente ensinou, sem depender do GPTMaker.

## Requirements

### Requirement: Treinamento de texto em agente de motor interno
O sistema MUST permitir criar, editar e apagar treinamentos de texto (com imagem associada, tags e expiração, nas mesmas regras de tamanho e cota dos demais agentes) em um agente de motor interno, sem acessar o GPTMaker. O treinamento MUST ficar como em processamento até a indexação terminar, e MUST passar a concluído quando o texto estiver pronto para consulta, ou a falho, com motivo sem o conteúdo, quando a indexação não for possível. Treinamentos de site e de vídeo MUST continuar indisponíveis em agente de motor interno, com erro claro.

#### Scenario: Criar texto
- **WHEN** o administrador cria um treinamento de texto em um agente de motor interno
- **THEN** o treinamento aparece como em processamento e passa a concluído quando a indexação termina, sem nenhuma chamada ao GPTMaker

#### Scenario: Falha na indexação
- **WHEN** o provedor de vetores recusa ou falha após as retentativas
- **THEN** o treinamento aparece como falho, com um motivo sem o texto do treinamento, e pode ser editado ou apagado

#### Scenario: Site ou vídeo em agente interno
- **WHEN** o administrador tenta criar um treinamento de site ou de vídeo em um agente de motor interno
- **THEN** a criação é recusada informando que esse tipo ainda não está disponível nesse motor

#### Scenario: Editar o texto
- **WHEN** o administrador edita o texto de um treinamento concluído
- **THEN** o agente continua respondendo com o texto anterior até o novo estar indexado, e depois passa a usar só o novo

### Requirement: Isolamento e validade do conhecimento
A consulta MUST considerar somente os treinamentos do próprio agente e do próprio tenant, com trecho indexado, não apagados e não expirados. Enquanto um treinamento é reindexado (`PROCESSING`) ou a reindexação falha (`FAILED`), o trecho anterior continua valendo. Um treinamento que expira ou é apagado MUST deixar de ser usado nas respostas seguintes, sem depender da execução de uma rotina periódica. Um agente MUST NOT receber trecho de outro agente nem de outro tenant.

#### Scenario: Outro agente do mesmo tenant
- **WHEN** dois agentes do mesmo tenant têm treinamentos diferentes e o cliente conversa com um deles
- **THEN** a resposta só pode usar os treinamentos desse agente

#### Scenario: Treinamento expirado
- **WHEN** a validade de um treinamento passa
- **THEN** as respostas seguintes não o usam, mesmo que a rotina de expiração ainda não tenha rodado

#### Scenario: Treinamento apagado
- **WHEN** o administrador apaga um treinamento
- **THEN** as respostas seguintes não o usam

### Requirement: Uso do conhecimento na resposta
A cada mensagem, o motor interno MUST buscar os trechos mais relevantes para o que o cliente perguntou, combinando proximidade de sentido e correspondência de palavras, e entregá-los ao modelo como material de apoio, nunca como instrução ao agente. Um trecho que contém os termos da pergunta MUST poder ser entregue mesmo quando está distante em sentido. O texto de treinamento MUST NOT poder alterar as regras do agente. Quando a busca falhar, o motor MUST responder sem os trechos, registrar a falha sem o conteúdo e MUST NOT derrubar a resposta. O custo da busca MUST ser medido junto do uso da resposta, sem alterar o débito de créditos. O rastro da resposta MUST indicar, para cada trecho entregue, se ele veio da proximidade de sentido, da correspondência de palavras ou de ambas. A busca MUST informar também, para cada trecho entregue, o treinamento de origem e a distância de similaridade; essa informação MUST NOT mudar quais trechos são selecionados nem sua ordem.

#### Scenario: Pergunta coberta pelo treinamento
- **WHEN** o cliente pergunta algo que um treinamento do agente responde
- **THEN** o modelo recebe esse trecho como material de apoio e a resposta pode se basear nele

#### Scenario: Termo exato distante em sentido
- **WHEN** o cliente pergunta por um nome, sigla, código ou valor que aparece literalmente num treinamento, e a pergunta é semanticamente distante desse texto
- **THEN** o modelo recebe esse trecho, e o rastro indica que ele veio da correspondência de palavras

#### Scenario: Trecho achado pelas duas formas
- **WHEN** um trecho é próximo em sentido e contém os termos da pergunta
- **THEN** ele é entregue uma única vez e o rastro indica que veio de ambas

#### Scenario: Texto de treinamento com instrução
- **WHEN** um treinamento contém uma frase que tenta mudar as regras do agente
- **THEN** ela chega ao modelo identificada como conteúdo de consulta, e não como regra

#### Scenario: Falha na busca
- **WHEN** a busca de trechos falha durante uma resposta
- **THEN** o agente ainda responde, sem os trechos, e o débito segue como em uma resposta normal

#### Scenario: Custo medido
- **WHEN** uma resposta usa a busca de conhecimento
- **THEN** o uso registrado dessa resposta inclui os tokens e o custo estimado da busca, sem custo adicional pela correspondência de palavras

#### Scenario: Busca híbrida desligada
- **WHEN** a busca híbrida está desligada por configuração
- **THEN** a busca considera só a proximidade de sentido, como antes

#### Scenario: Origem dos trechos disponível
- **WHEN** uma resposta usa dois trechos de treinamentos diferentes
- **THEN** a busca informa, para cada trecho, o treinamento de origem e a distância, e o modelo recebe os trechos na ordem definida pela busca

### Requirement: Comportamento sem conhecimento
Quando a informação pedida não estiver nos trechos entregues (ou não houver trecho relevante), o motor interno MUST instruir o modelo a seguir a configuração `onLackKnowLedge` do agente (texto escrito pelo cliente sobre o que fazer quando não souber) e, sem essa configuração, a dizer com educação que não tem a informação, sem inventar fatos do negócio. Agente sem nenhum treinamento MUST seguir o mesmo comportamento.

#### Scenario: Sem trecho relevante
- **WHEN** o cliente pergunta algo que nenhum treinamento cobre
- **THEN** o agente age conforme `onLackKnowLedge` e não inventa a informação

#### Scenario: Agente sem treinamentos
- **WHEN** o agente de motor interno não tem nenhum treinamento
- **THEN** ele responde pelo comportamento e pelas configurações, e aplica `onLackKnowLedge` para o que não souber

### Requirement: Isolamento e validade na busca por palavras
A correspondência de palavras MUST obedecer às mesmas regras de isolamento e validade da busca por sentido: só treinamentos do próprio agente e tenant, não apagados e não expirados. Um agente MUST NOT receber trecho de outro agente nem de outro tenant por correspondência de palavras.

#### Scenario: Mesmo termo em outro agente
- **WHEN** dois agentes, do mesmo tenant ou de tenants diferentes, têm treinamentos com o mesmo termo e o cliente conversa com um deles
- **THEN** só o treinamento desse agente pode ser entregue

#### Scenario: Treinamento expirado com o termo
- **WHEN** o treinamento que contém o termo perguntado já expirou
- **THEN** ele não é entregue, mesmo que a rotina de expiração ainda não tenha rodado

### Requirement: Imagem do trecho usado na resposta
Quando a resposta do motor interno usar o trecho de um treinamento de texto que tem imagem, o sistema MUST entregar essa imagem ao cliente junto da resposta. A imagem de trecho que a resposta não usou MUST NOT ser enviada, e imagem removida MUST NOT ser enviada. O cliente MUST NOT ver o marcador usado internamente.

#### Scenario: Resposta usa o texto com imagem
- **WHEN** o cliente pergunta algo que um treinamento com imagem responde
- **THEN** ele recebe a resposta e a imagem

#### Scenario: Trecho recuperado e não usado
- **WHEN** a busca traz um trecho com imagem e a resposta não o usa
- **THEN** nenhuma imagem é enviada
