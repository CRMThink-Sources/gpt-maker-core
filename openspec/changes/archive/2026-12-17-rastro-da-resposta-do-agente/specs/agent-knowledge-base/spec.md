# Spec Delta

## MODIFIED Requirements

### Requirement: Uso do conhecimento na resposta
A cada mensagem, o motor interno MUST buscar os trechos mais próximos do que o cliente perguntou e entregá-los ao modelo como material de apoio, nunca como instrução ao agente. O texto de treinamento MUST NOT poder alterar as regras do agente. A busca MUST informar, para cada trecho entregue, o treinamento de origem e a distância de similaridade, para que o rastro da resposta o registre; essa informação MUST NOT mudar quais trechos são selecionados nem sua ordem. Quando a busca falhar, o motor MUST responder sem os trechos, registrar a falha sem o conteúdo e MUST NOT derrubar a resposta. O custo da busca MUST ser medido junto do uso da resposta, sem alterar o débito de créditos.

#### Scenario: Pergunta coberta pelo treinamento
- **WHEN** o cliente pergunta algo que um treinamento do agente responde
- **THEN** o modelo recebe esse trecho como material de apoio e a resposta pode se basear nele

#### Scenario: Texto de treinamento com instrução
- **WHEN** um treinamento contém uma frase que tenta mudar as regras do agente
- **THEN** ela chega ao modelo identificada como conteúdo de consulta, e não como regra

#### Scenario: Falha na busca
- **WHEN** a busca de trechos falha durante uma resposta
- **THEN** o agente ainda responde, sem os trechos, e o débito segue como em uma resposta normal

#### Scenario: Custo medido
- **WHEN** uma resposta usa a busca de conhecimento
- **THEN** o uso registrado dessa resposta inclui os tokens e o custo estimado da busca

#### Scenario: Origem dos trechos disponível
- **WHEN** uma resposta usa dois trechos de treinamentos diferentes
- **THEN** a busca informa, para cada trecho, o treinamento de origem e a distância, e o modelo recebe os mesmos trechos e a mesma ordem de antes
