## ADDED Requirements

### Requirement: Custo e margem das análises de resposta
O uso do agente no backoffice MUST incluir um bloco `analyses` com, por dia de Brasília e no total do período, a quantidade de análises por IA de respostas do agente, quantas foram parciais e quantas tiveram a entrada cortada, os tokens, o custo em dólar e em reais informado pelo provedor, os créditos efetivamente debitados no razão (`ref_type = 'response_analysis'`) e seu valor em reais, a margem (valor dos créditos menos o custo em reais) e o custo médio por análise. O custo MUST somar só análises com custo informado; as demais MUST ser contadas em `withoutCost`, sem estimativa. As taxas MUST ser as mesmas do uso das respostas (câmbio e valor do crédito vigentes). Os totais e a margem das respostas MUST NOT incluir as análises. Para agente cujo motor não mede uso, o bloco MUST vir zerado. A leitura MUST ser somente leitura, restrita ao tenant e ao agente da rota, sem texto de conversa e sem auditoria nova.

#### Scenario: Período com análises
- **WHEN** o operador abre o uso de um agente interno que teve 3 análises no período, cada uma debitando 5 créditos e com custo informado
- **THEN** `analyses.totals` mostra 3 análises, 15 créditos com o valor em reais, o custo somado em dólar e reais, a margem e o custo médio

#### Scenario: Análise sem custo informado
- **WHEN** uma das análises do período não tem custo informado pelo provedor
- **THEN** ela entra na contagem e em `withoutCost`, fica fora da soma do custo, e a tela avisa que o total é parcial

#### Scenario: Respostas não são afetadas
- **WHEN** o agente teve respostas e análises no mesmo período
- **THEN** `totals` e a margem das respostas são os mesmos que seriam sem as análises

#### Scenario: Débito ainda não lançado
- **WHEN** uma análise está gravada, mas o razão não tem o débito dela
- **THEN** ela conta como análise e como custo, mas não rende crédito nem entra na margem

#### Scenario: Agente sem uso medido ou de outro tenant
- **WHEN** o agente é do GPTMaker ou pertence a outro tenant
- **THEN** o bloco vem zerado no primeiro caso e a rota responde 404 no segundo, como o uso atual
