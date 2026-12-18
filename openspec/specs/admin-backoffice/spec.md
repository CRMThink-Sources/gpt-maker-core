# admin-backoffice Specification

## Purpose
Operação da plataforma pela CRMThink no backoffice: portais, agentes, modelos, planos e auditoria.

## Requirements

### Requirement: Acesso restrito ao backoffice
O sistema MUST disponibilizar backoffice interno acessível apenas a operadores da empresa, com autenticação própria (fora do Bitrix) e perfis `ADMIN` e `SUPPORT`.

#### Scenario: Operador sem perfil ADMIN
- **WHEN** um operador `SUPPORT` tenta alterar plano ou conceder créditos
- **THEN** o sistema responde 403

### Requirement: Gestão de direitos dos planos
O sistema MUST permitir a operadores `ADMIN` cadastrar e editar, para cada plano do SPA de Planos (lido via `crmthink-platform`), os direitos do GPTMaker: créditos por ciclo, modelos permitidos, limites de treinamento e, para pacotes, a quantidade de créditos. Preço, intervalo e preço no Stripe MUST ser mantidos no SPA, não no backoffice. Alterações de direitos MUST NOT afetar assinaturas vigentes até o próximo ciclo.

#### Scenario: Editar plano com assinantes
- **WHEN** um plano com assinaturas ativas é editado
- **THEN** as novas condições valem para assinantes a partir do próximo ciclo

### Requirement: Gestão de tenants
O sistema MUST permitir listar tenants com status, plano, saldo e agentes, suspender/reativar tenant e conceder créditos avulsos com justificativa obrigatória. Troca de plano MUST ocorrer pelo `crmthink-platform` (modalidade `stripe`) ou pelo SPA (modalidade `manual`).

#### Scenario: Conceder créditos
- **WHEN** um `ADMIN` concede créditos informando quantidade e justificativa
- **THEN** o sistema lança `TOPUP` na carteira `EXTRA` (expira ao fim do ciclo corrente, junto com o plano) com autor e justificativa

#### Scenario: Suspender tenant
- **WHEN** um `ADMIN` suspende um tenant
- **THEN** os agentes do tenant são inativados e mensagens deixam de ser encaminhadas ao GPTMaker

### Requirement: Telas de catálogo de modelos e workspace
O backoffice MUST oferecer telas para o catálogo de modelos (`ai-model-catalog`) e para o workspace GPTMaker (`gptmaker-workspace`): status e créditos do workspace, agentes órfãos e agentes `OUT_OF_SYNC`, com ações de remover ou vincular órfãos.

#### Scenario: Vincular agente órfão
- **WHEN** um `ADMIN` vincula um agente órfão a um tenant
- **THEN** o agente passa a constar no registro local do tenant, com o nome sem o prefixo legado `[<tenantCode>]` também no GPTMaker

### Requirement: Visão de assinaturas
O backoffice MUST exibir, por tenant, a projeção local da assinatura (modalidade, status, período, plano, carência), os últimos eventos recebidos do `crmthink-platform` e o link para o item no SPA de Assinaturas. Criação e alteração de assinaturas manuais MUST ser feitas no SPA, não no backoffice.

#### Scenario: Consultar assinatura
- **WHEN** um operador abre o detalhe de um tenant
- **THEN** o sistema mostra a assinatura atual, os eventos recebidos e o link para o SPA

### Requirement: Auditoria de ações
O sistema MUST registrar trilha de auditoria de todas as ações do backoffice (autor, data, ação, antes/depois).

#### Scenario: Consultar auditoria
- **WHEN** um `ADMIN` consulta a auditoria de um tenant
- **THEN** o sistema lista as ações realizadas sobre aquele tenant em ordem cronológica

### Requirement: Tenant parceiro
O backoffice MUST permitir marcar e desmarcar um tenant como parceiro. Só tenants parceiros podem assumir o controle do comportamento dos seus agentes (spec agent-function-configuration). A alteração MUST ser registrada na auditoria do backoffice. Desmarcar um tenant MUST NOT alterar agentes já em controle assumido; ele só deixa de poder assumir o controle de outros agentes.

#### Scenario: Marcar parceiro
- **WHEN** o operador do backoffice marca um tenant como parceiro
- **THEN** os administradores do app desse tenant passam a ver a opção de assumir o controle, e a ação fica na auditoria

#### Scenario: Desmarcar parceiro
- **WHEN** o operador desmarca um tenant que tem um agente em controle assumido
- **THEN** o agente continua com o comportamento editado, e o tenant não consegue assumir o controle de outros agentes

### Requirement: Gestão de templates de função
O backoffice MUST oferecer uma área de templates de função para editar o rascunho, ver a prévia com respostas de exemplo, testar no agente de sandbox, publicar versões, comparar versões e restaurar uma versão antiga (spec agent-function-templates). A área MUST mostrar, por versão, quantos agentes ainda estão nela.

#### Scenario: Agentes por versão
- **WHEN** o operador abre o template Suporte
- **THEN** o backoffice lista as versões publicadas com a quantidade de agentes em cada uma

### Requirement: Editor visual de templates e blocos
O backoffice MUST permitir criar e editar o rascunho de um template e de um bloco sem escrever JSON, em seções: geral (nome, descrição, tipo no GPTMaker, settings derivados, blocos incluídos, dados da empresa), formulário (campos, opções com trecho, campos dependentes, itens da base), texto do agente e ações (intenções). O editor JSON MUST continuar disponível como seção avançada, sincronizado com as demais: o que é editado numa aparece na outra. O editor MUST mostrar, enquanto o operador edita e sem salvar, o tamanho do comportamento no pior caso e os problemas que impedem a publicação (spec agent-function-templates, "Validação de orçamento" e "Texto do comportamento sem lógica"), apontando o campo, a opção ou a ação com problema.

#### Scenario: Criar campo de escolha sem JSON
- **WHEN** o operador adiciona um campo de escolha, escreve o rótulo, adiciona duas opções com rótulo e trecho e salva
- **THEN** o rascunho é gravado com o campo, o id gerado a partir do rótulo e os valores das opções gerados, e o JSON da seção avançada mostra o mesmo conteúdo

#### Scenario: Campo dependente
- **WHEN** o operador adiciona um campo dependente dentro de uma opção
- **THEN** o campo aparece aninhado sob a opção no editor e só é exigido no formulário do cliente quando a opção é escolhida

#### Scenario: Marcador pelo editor
- **WHEN** o operador edita o texto do agente ou o trecho de uma opção
- **THEN** o editor oferece para inserir só marcadores que existem naquele ponto (campos do formulário, marcadores do sistema, blocos incluídos) e destaca marcador que não existe

#### Scenario: Problema visto antes de publicar
- **WHEN** uma alteração deixa o pior caso acima de 3000 caracteres ou um dependente sem uso
- **THEN** o editor mostra o problema e a contribuição de cada campo antes de o operador salvar ou publicar

#### Scenario: JSON inválido na seção avançada
- **WHEN** o operador deixa o JSON da seção avançada inválido
- **THEN** as demais seções não são alteradas até o JSON voltar a ser válido, e o erro aparece com o caminho do campo

### Requirement: Nova função a partir de outra
O backoffice MUST permitir criar uma função nova copiando o rascunho de uma função existente, informando só código, nome e descrição. A cópia MUST ser independente: alterar uma não muda a outra.

#### Scenario: Duplicar Suporte
- **WHEN** o operador cria a função "Suporte técnico" a partir de Suporte
- **THEN** a nova função nasce com o rascunho de Suporte, sem versões publicadas, e editar o rascunho dela não altera Suporte
