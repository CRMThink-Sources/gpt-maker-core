# agent-training Specification

## Purpose
Treinamentos do agente: o conhecimento que o cliente cadastra para ele consultar.

## Requirements

### Requirement: Cadastro de treinamento
O sistema MUST permitir adicionar treinamentos a um agente nos tipos `TEXT`, `WEBSITE` e `VIDEO`, enviando-os ao GPTMaker via `POST /agents/{id}/trainings` e persistindo localmente tipo, conteúdo/URL e status. O cliente MUST poder adicionar textos manualmente; os itens estruturados do formulário da função (spec agent-function-configuration) MUST gerar textos vinculados à função. Em agente com função, `WEBSITE` e `VIDEO` MUST ser aceitos só com o modo avançado ligado. Treinamentos e re-treinamentos MUST NOT consumir créditos do tenant (os limites de treinamento são definidos pelo plano). O texto de um treinamento `TEXT` MUST ter no máximo 1028 caracteres, na criação e na edição.

#### Scenario: Treinamento não debita créditos
- **WHEN** um treinamento é criado, reprocessado ou re-treinado automaticamente
- **THEN** nenhum lançamento é feito no ledger de créditos do tenant

#### Scenario: Treinamento de texto
- **WHEN** a publicação da função cria um item da base de conhecimento
- **THEN** o sistema cria o treinamento no GPTMaker e o registra localmente, vinculado ao item, com status `PROCESSING` ou `DONE` conforme retorno

#### Scenario: Treinamento de website
- **WHEN** o administrador, com o modo avançado ligado, informa uma URL de site com opção de subpáginas e intervalo de re-treinamento
- **THEN** o sistema envia `website`, `trainingSubPages` e `trainingInterval` ao GPTMaker e registra o treinamento

#### Scenario: Site ou vídeo sem modo avançado
- **WHEN** o administrador tenta adicionar treinamento de site ou vídeo com o modo avançado desligado
- **THEN** o sistema recusa com erro de validação sem chamar o GPTMaker

### Requirement: Atualização de status do treinamento
O sistema MUST acompanhar o status do processamento do treinamento usando o `callbackUrl` do GPTMaker e atualizar o registro local.

#### Scenario: Callback de conclusão
- **WHEN** o GPTMaker chama o `callbackUrl` informando conclusão do treinamento
- **THEN** o sistema valida o token do callback, atualiza o status para `DONE` e o frontend reflete a mudança

#### Scenario: Callback de falha
- **WHEN** o callback informa falha
- **THEN** o status fica `FAILED` e o usuário pode reenviar o treinamento

### Requirement: Listagem, edição e remoção de treinamentos
O sistema MUST listar os treinamentos do agente, indicando quais são gerados pela função, permitir editar treinamentos de texto manuais (`PUT /trainings/{id}`) e remover os não gerados pela função (`DELETE /trainings/{id}`), mantendo local e GPTMaker consistentes. Treinamentos gerados pela função MUST ser alterados e removidos só pela publicação do formulário.

#### Scenario: Editar treinamento de texto
- **WHEN** o administrador altera o texto de um treinamento `TEXT`
- **THEN** o GPTMaker é atualizado e o registro local reflete o novo conteúdo

#### Scenario: Remover treinamento
- **WHEN** o administrador remove um treinamento
- **THEN** o treinamento é removido no GPTMaker e marcado como removido localmente

#### Scenario: Divergência com GPTMaker
- **WHEN** a listagem local difere da listagem retornada por `GET /agents/{id}/trainings`
- **THEN** o sistema sincroniza o estado local a partir do GPTMaker, sendo o GPTMaker a fonte da verdade para treinamentos, e marca a configuração da função para republicação se um treinamento gerado sumiu

#### Scenario: Treinamento gerado pela função
- **WHEN** o administrador tenta editar ou remover pela tela de treinamentos um treinamento gerado por item do formulário
- **THEN** o sistema recusa e orienta a alterar o item no formulário da função

#### Scenario: Remover treinamento do modo avançado
- **WHEN** o administrador remove um treinamento de site ou vídeo
- **THEN** o treinamento é removido no GPTMaker e marcado como removido localmente

### Requirement: Limites de treinamento por plano
O sistema MUST aplicar o limite de quantidade de treinamentos definido no plano do tenant, contando os treinamentos gerados pela função e os de site e vídeo do modo avançado. O limite de tamanho total de documentos deixa de se aplicar, porque o treinamento por documento não é mais oferecido.

#### Scenario: Limite excedido
- **WHEN** um novo treinamento, gerado pela publicação da função ou adicionado no modo avançado, ultrapassa o limite do plano
- **THEN** o sistema recusa com erro `PLAN_TRAINING_LIMIT`
