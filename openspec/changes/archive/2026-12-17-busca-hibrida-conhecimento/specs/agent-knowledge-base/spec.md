## MODIFIED Requirements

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

## ADDED Requirements

### Requirement: Isolamento e validade na busca por palavras
A correspondência de palavras MUST obedecer às mesmas regras de isolamento e validade da busca por sentido: só treinamentos do próprio agente e tenant, não apagados e não expirados. Um agente MUST NOT receber trecho de outro agente nem de outro tenant por correspondência de palavras.

#### Scenario: Mesmo termo em outro agente
- **WHEN** dois agentes, do mesmo tenant ou de tenants diferentes, têm treinamentos com o mesmo termo e o cliente conversa com um deles
- **THEN** só o treinamento desse agente pode ser entregue

#### Scenario: Treinamento expirado com o termo
- **WHEN** o treinamento que contém o termo perguntado já expirou
- **THEN** ele não é entregue, mesmo que a rotina de expiração ainda não tenha rodado
