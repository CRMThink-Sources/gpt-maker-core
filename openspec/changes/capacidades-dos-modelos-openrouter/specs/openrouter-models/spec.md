# Spec Delta

## ADDED Requirements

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
