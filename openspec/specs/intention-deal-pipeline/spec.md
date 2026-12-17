# intention-deal-pipeline Specification

## Purpose
Garantir que a ação de registrar negócio de uma intenção atue no funil configurado, sem alterar negócios de outros funis.

## Requirements

### Requirement: O negócio registrado fica no funil configurado
A ação `UPSERT_DEAL` MUST conferir o funil do negócio vinculado ao diálogo antes de atualizá-lo. Se o negócio estiver no funil configurado na ação, MUST atualizá-lo (campos e etapa). Se estiver em outro funil, MUST criar um negócio novo no funil e na etapa configurados, com o contato e a empresa do vínculo, e MUST NOT alterar o negócio antigo. Sem negócio vinculado, MUST criar um negócio como antes. O resultado MUST informar o negócio criado ou atualizado e, quando houve criação por funil diferente, o negócio anterior. Falha ao ler o negócio MUST ser erro da ação, sem atualização às cegas.

#### Scenario: Negócio vinculado no funil certo
- **WHEN** o diálogo está vinculado a um negócio do funil configurado
- **THEN** o negócio é atualizado com os campos e a etapa configurados e o resultado traz `created: false`

#### Scenario: Negócio vinculado em outro funil
- **WHEN** o diálogo está vinculado a um negócio de outro funil
- **THEN** um negócio novo é criado no funil e na etapa configurados, com o contato e a empresa do vínculo; o negócio antigo não é modificado; o resultado traz `created: true` e `previousDealId`

#### Scenario: Sem negócio vinculado
- **WHEN** o diálogo não tem negócio vinculado
- **THEN** um negócio é criado no funil configurado, como antes

#### Scenario: Falha ao ler o negócio
- **WHEN** a leitura do negócio vinculado falha
- **THEN** a ação falha com o erro do Bitrix e nenhum negócio é criado nem atualizado

### Requirement: Passos seguintes usam o negócio da execução
Depois de um `UPSERT_DEAL`, os passos da mesma execução que agem sobre a entidade do diálogo (como `TIMELINE_COMMENT`) MUST usar o negócio que o `UPSERT_DEAL` criou ou atualizou, e não o negócio vinculado ao diálogo. Sem `UPSERT_DEAL` na execução, MUST seguir o vínculo do diálogo.

#### Scenario: Comentário no negócio novo
- **WHEN** o `UPSERT_DEAL` cria um negócio novo e o passo seguinte é `TIMELINE_COMMENT`
- **THEN** o comentário é gravado no negócio novo

#### Scenario: Sem UPSERT_DEAL
- **WHEN** a execução só tem `TIMELINE_COMMENT`
- **THEN** o comentário vai para a entidade vinculada ao diálogo, como antes

### Requirement: Sem negócio duplicado na mesma conversa
Ao criar um negócio por funil diferente, a ação MUST reaproveitar o negócio aberto do mesmo contato, no funil configurado, que a mesma intenção criou nas últimas 24 horas, em vez de criar outro. Falha na busca MUST NOT impedir o registro: segue para a criação.

#### Scenario: Segunda qualificação no mesmo diálogo
- **WHEN** a mesma intenção roda de novo no diálogo cujo vínculo continua no funil errado
- **THEN** o negócio criado na primeira vez é atualizado e nenhum outro é criado

### Requirement: Comentário configurado na função cai no negócio certo
Um passo `TIMELINE_COMMENT` configurado numa intenção depois do `UPSERT_DEAL` MUST gravar o comentário no negócio que o `UPSERT_DEAL` criou ou atualizou. Esta capacidade MUST NOT exigir mudança nos templates do seed: a função apenas inclui o passo no JSON publicado pelo backoffice.

#### Scenario: Função com resumo configurado
- **WHEN** a intenção tem `UPSERT_DEAL` seguido de `TIMELINE_COMMENT` com as respostas coletadas e o negócio vinculado era de outro funil
- **THEN** o negócio novo é criado e o comentário com o resumo aparece na linha do tempo dele, não na do negócio antigo
