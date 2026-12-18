# crm-semantic-layer Specification

## Purpose
Traduz o CRM do Bitrix24 de cada cliente (campos técnicos, listas, funis e etapas) em conceitos de negócio com nome e significado, e define quais dados o agente de IA pode ler.

## Requirements

### Requirement: Catálogo de campos por tenant
O sistema MUST manter, por tenant, um catálogo dos campos de lead, negócio, contato e empresa do portal Bitrix24, montado a partir dos metadados do próprio portal. Cada campo MUST ter código, entidade, tipo, rótulo amigável (rótulo do formulário para campos `UF_*`, título para campos padrão), valores aceitos quando for lista ou booleano e uma descrição de significado opcional escrita pelo cliente. Campos de funil e etapa MUST ser resolvidos para os nomes reais dos funis e etapas do portal, com a semântica da etapa (em andamento, ganha, perdida).

#### Scenario: Campo personalizado com rótulo
- **WHEN** o portal tem o campo `UF_CRM_1712345678` com rótulo de formulário "Origem do lead" e itens Instagram, Indicação e Site
- **THEN** o catálogo apresenta o campo como "Origem do lead", tipo lista, com esses três valores aceitos

#### Scenario: Etapa resolvida pelo nome
- **WHEN** um negócio está na etapa `C3:PREPARATION` do funil "Vendas B2B", cujo nome configurado é "Proposta enviada"
- **THEN** a etapa é apresentada como funil "Vendas B2B", etapa "Proposta enviada", situação em andamento

#### Scenario: Campo removido no portal
- **WHEN** um campo exposto deixa de existir nos metadados do portal
- **THEN** o campo deixa de ser entregue ao agente e aparece no painel como indisponível, sem apagar a descrição escrita pelo cliente

### Requirement: Exposição somente por lista de permissão
O agente MUST receber apenas os campos que o cliente marcou como expostos. Por padrão, nenhum campo personalizado é exposto; um conjunto mínimo de campos padrão (nome, empresa, responsável, funil, etapa, valor, moeda e datas de criação e fechamento) MUST vir pré-selecionado na primeira configuração e pode ser desmarcado. Campos de telefone e e-mail MUST NOT ser expostos sem marcação explícita.

#### Scenario: Campo não exposto
- **WHEN** um negócio tem o campo "Margem interna" e o cliente não o marcou como exposto
- **THEN** nenhuma resposta ao agente contém esse campo nem seu valor

#### Scenario: Primeira configuração
- **WHEN** o cliente abre a configuração do CRM pela primeira vez
- **THEN** apenas o conjunto mínimo de campos padrão está marcado e os campos personalizados aparecem desmarcados

#### Scenario: Funil e etapa configuráveis
- **WHEN** o cliente deixa de expor o campo Etapa do negócio
- **THEN** os negócios entregues ao agente não trazem a etapa nem a situação (em andamento, ganha, perdida), e o funil continua sendo entregue enquanto estiver exposto

### Requirement: Tradução de valores
Todo valor entregue ao agente MUST estar traduzido: listas e status pelo nome do item, booleanos como "Sim"/"Não", usuários pelo nome, funis e etapas pelo nome, datas em ISO 8601 e valores monetários com a moeda. Códigos técnicos de campo, de item de lista ou de etapa MUST NOT aparecer na resposta ao agente. Valor que não puder ser traduzido (item de lista inexistente) MUST ser omitido.

#### Scenario: Valor de lista traduzido
- **WHEN** o campo "Origem do lead" de um contato tem o id de item 46, correspondente a "Indicação"
- **THEN** o agente recebe "Origem do lead: Indicação" e nunca o número 46

#### Scenario: Item inexistente
- **WHEN** o valor gravado no campo não corresponde a nenhum item atual da lista
- **THEN** o campo é omitido da resposta

### Requirement: Configuração pelo painel
O sistema MUST permitir ao administrador do tenant, no painel do app, listar os campos do catálogo por entidade (contato, negócio, lead e empresa), marcar ou desmarcar a exposição e escrever ou editar a descrição de significado de cada campo (até 300 caracteres). As alterações MUST valer para as próximas consultas do agente sem reinstalação nem reconfiguração no GPTMaker.

A tela MUST explicar o próprio propósito em dois passos: escolher os campos que o agente pode ler e descrever o que cada um significa. Cada entidade MUST trazer uma frase dizendo quando o agente usa aqueles campos. Cada campo MUST ser apresentado pelo nome e pelo tipo em linguagem do usuário; o código técnico do campo MUST NOT aparecer no texto da linha e fica disponível apenas como dica. Campo personalizado exposto sem descrição MUST exibir um aviso pedindo a explicação, porque o nome sozinho raramente diz ao agente o que ele significa. Campo padrão exposto sem descrição MUST NOT exibir o aviso e mostra apenas o acesso discreto para descrever, para quem pode alterar.

Cada entidade MUST exibir uma prévia do que o agente recebe, montada só com os campos expostos daquela entidade: nome do campo, um valor de exemplo coerente com o campo (um dos valores aceitos, quando for lista; um valor típico, quando for um campo padrão conhecido como nome ou cargo; senão, um valor coerente com o tipo) e a descrição, quando houver. A prévia MUST NOT ler dados reais de clientes do portal e MUST se atualizar assim que um campo é adicionado, removido ou tem a descrição alterada.

Os funis e etapas MUST NOT ter seção própria no painel, porque não têm configuração própria: o que o agente recebe de funil e etapa é decidido pela exposição dos campos Funil e Etapa do negócio.

#### Scenario: Descrever um campo
- **WHEN** o administrador escreve "Canal pelo qual o cliente chegou; Indicação tem prioridade no atendimento" no campo "Origem do lead"
- **THEN** a descrição é salva e passa a acompanhar o campo nas próximas respostas ao agente

#### Scenario: Isolamento entre tenants
- **WHEN** um administrador tenta ler ou alterar o catálogo usando o identificador de um campo de outro tenant
- **THEN** o sistema responde como recurso inexistente e nada é alterado

#### Scenario: Propósito da tela
- **WHEN** o administrador abre a tela "CRM para o agente"
- **THEN** vê os dois passos (escolher campos e descrever o significado) e, na entidade aberta, a frase dizendo quando o agente usa aqueles campos

#### Scenario: Código técnico só como dica
- **WHEN** o campo `UF_CRM_1712345678` "Origem do lead" está exposto
- **THEN** a linha mostra "Origem do lead" e o tipo "Lista", e o código `UF_CRM_1712345678` aparece apenas ao passar o mouse

#### Scenario: Campo personalizado exposto sem descrição
- **WHEN** um campo personalizado exposto não tem descrição
- **THEN** a linha mostra um aviso pedindo para explicar o campo, com acesso direto à edição da descrição para quem pode alterar

#### Scenario: Campo padrão exposto sem descrição
- **WHEN** o campo padrão "Sobrenome" está exposto sem descrição
- **THEN** a linha não mostra o aviso e oferece só o link discreto para adicionar descrição a quem pode alterar

#### Scenario: Prévia do que o agente recebe
- **WHEN** os campos expostos de contato são "Origem do lead" (lista Instagram, Indicação, Site; descrição "Canal pelo qual o cliente chegou") e "Plano" (sem descrição)
- **THEN** a prévia da aba Contato mostra "Origem do lead" com um dos valores aceitos e a descrição, e "Plano" com um valor de exemplo e sem descrição

#### Scenario: Prévia acompanha a configuração
- **WHEN** o administrador remove um campo ou salva uma nova descrição
- **THEN** a prévia da entidade passa a refletir a mudança sem recarregar a tela

#### Scenario: Entidade sem campos expostos
- **WHEN** nenhum campo de empresa está exposto
- **THEN** a prévia da aba Empresa informa que o agente não recebe dados de empresa

#### Scenario: Funis fora do painel
- **WHEN** o administrador abre a tela "CRM para o agente"
- **THEN** não há aba nem seção de funis, e os campos Funil e Etapa podem ser adicionados ou removidos na aba Negócio como os demais campos

### Requirement: Metadados atualizados
O catálogo MUST refletir campos, itens de lista, funis e etapas criados ou alterados no portal em até 10 minutos, e o administrador MUST poder forçar a atualização pelo painel.

#### Scenario: Nova etapa no funil
- **WHEN** o cliente cria uma etapa no funil do Bitrix24
- **THEN** em até 10 minutos, ou imediatamente após "atualizar" no painel, a etapa aparece no catálogo e nas respostas ao agente
