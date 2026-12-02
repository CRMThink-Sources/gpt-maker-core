# agent-channel-activation Specification

## Purpose

Permite que o cliente coloque o atendente de IA para atender num canal aberto do Bitrix24 sem sair do app: ver em que canal o agente atende, ligá-lo a um canal, desligá-lo e entender, em linguagem simples, o estado e o que cada ação muda.

## ADDED Requirements

### Requirement: Mostrar onde o agente atende
O sistema MUST exibir, no detalhe de cada agente, a seção "Canal de atendimento" com o estado atual do agente, lido do Bitrix no momento da consulta (o Bitrix é a fonte da verdade). O estado MUST ser exatamente um de: **atendendo** (com o nome do canal), **sem canal** (o agente não é o bot de nenhum canal) ou **indisponível** (não foi possível consultar o Bitrix, com o motivo em linguagem do cliente e a opção de tentar de novo). Agente com mais de um canal ligado MUST listar todos. Mudança feita diretamente no Bitrix MUST aparecer na consulta seguinte sem ação do cliente.

#### Scenario: Agente atendendo num canal
- **WHEN** o cliente abre um agente que é o bot de boas-vindas do canal "WhatsApp Vendas"
- **THEN** a seção mostra "Atendendo no canal WhatsApp Vendas" com a ação de desligar

#### Scenario: Agente sem canal
- **WHEN** o cliente abre um agente que não está ligado a nenhum canal
- **THEN** a seção mostra que o agente ainda não atende ninguém, explica o motivo ("ele precisa ser ligado a um canal para responder clientes") e oferece a ação principal "Colocar para atender"

#### Scenario: Mudança feita no Bitrix
- **WHEN** o administrador troca o bot do canal diretamente no Bitrix e o cliente reabre ou atualiza a seção
- **THEN** o estado mostrado reflete a configuração atual do Bitrix

#### Scenario: Bitrix indisponível
- **WHEN** a consulta ao Bitrix falha por indisponibilidade
- **THEN** a seção mostra "Não conseguimos consultar o Bitrix agora", mantém o restante da página utilizável e oferece "Tentar de novo"

### Requirement: Listar os canais abertos do portal
O sistema MUST listar os canais abertos do portal do tenant para o cliente escolher, mostrando para cada canal o nome, se está ativo e qual bot o atende hoje (nenhum, este agente, outro agente do app ou um bot que não é do app). O sistema MUST NOT listar canais de outro portal e MUST tratar a lista como vazia, sem erro, quando o portal não tem canais, oferecendo o caminho para criar um canal no Bitrix.

#### Scenario: Escolher entre vários canais
- **WHEN** o cliente clica em "Colocar para atender" num portal com três canais
- **THEN** os três aparecem com nome, situação (ativo/inativo) e quem os atende hoje, e o cliente seleciona um

#### Scenario: Portal sem canais
- **WHEN** o portal não tem nenhum canal aberto
- **THEN** o sistema explica que é preciso criar um canal no Bitrix24, indica onde (Contact Center) e oferece "Atualizar lista" para voltar depois

### Requirement: Ligar o agente a um canal
O sistema MUST permitir a quem gerencia agentes ligar o agente a um canal aberto escolhido, definindo o bot do agente como o bot de boas-vindas do canal e habilitando-o. A ação MUST alterar somente a configuração do bot do canal e MUST preservar as demais configurações do canal (fila, horário, CRM, mensagens, avaliação). Agente inativo ou removido MUST NOT ser ligado a um canal, com a explicação de que precisa estar ativo. Depois de aplicar, o sistema MUST reler o canal no Bitrix e confirmar ao cliente o resultado real; se a leitura não confirmar o agente como bot do canal, MUST informar que a ligação não foi concluída em vez de mostrar sucesso.

#### Scenario: Ligar a um canal sem bot
- **WHEN** o cliente escolhe um canal que não tem bot e confirma
- **THEN** o agente passa a ser o bot do canal, a seção mostra "Atendendo no canal X" e as demais configurações do canal permanecem como estavam

#### Scenario: Canal que já tem outro agente ou bot
- **WHEN** o cliente escolhe um canal cujo bot atual é outro agente ou um bot de fora do app
- **THEN** o sistema mostra, antes de confirmar, quem atende o canal hoje e que ele será substituído, e só aplica depois da confirmação explícita

#### Scenario: Agente inativo
- **WHEN** o cliente tenta ligar um agente inativo
- **THEN** o sistema não altera o canal e orienta a ativar o agente primeiro

#### Scenario: Ligação não confirmada
- **WHEN** o Bitrix aceita a alteração mas a releitura do canal não mostra o agente como bot
- **THEN** o sistema informa que não foi possível confirmar a ligação e indica o caminho manual no Bitrix

#### Scenario: Agente de outro tenant
- **WHEN** a requisição usa o id de um agente de outro tenant
- **THEN** o sistema responde 404 e não consulta nem altera nenhum canal

### Requirement: Desligar o agente de um canal
O sistema MUST permitir desligar o agente de um canal em que ele é o bot, desabilitando o bot de boas-vindas do canal. A ação MUST pedir confirmação explicando o efeito ("novas conversas do canal deixam de ser atendidas pela IA e vão para a fila de atendentes") e MUST NOT alterar canais em que o agente não é o bot, nem as demais configurações do canal.

#### Scenario: Desligar com confirmação
- **WHEN** o cliente desliga o agente do canal X e confirma
- **THEN** o canal deixa de ter o agente como bot, a seção volta a "sem canal" e conversas já abertas seguem o comportamento do Bitrix

#### Scenario: Cancelar a confirmação
- **WHEN** o cliente fecha a confirmação sem confirmar
- **THEN** nada é alterado

### Requirement: Permissão e erros do Bitrix em linguagem do cliente
O sistema MUST restringir ligar e desligar a quem tem permissão de gerenciar agentes (listar e ver estado MAY ser feito por qualquer usuário do app). Quando o Bitrix recusar a operação por falta de permissão ou de escopo do app, o sistema MUST explicar em linguagem simples que o usuário não pode alterar canais, MUST indicar o caminho manual (Contact Center → Canais abertos → Chatbot) e MUST NOT expor códigos de erro ou mensagens técnicas do Bitrix. Toda chamada MUST usar o portal do tenant da sessão.

#### Scenario: Sem permissão para alterar canais
- **WHEN** o Bitrix responde que o usuário não pode editar canais
- **THEN** o cliente vê que falta permissão no Bitrix, a orientação para pedir a um administrador e o passo a passo manual

#### Scenario: Usuário sem permissão de gerenciar agentes
- **WHEN** um usuário sem a permissão de gerenciar tenta ligar ou desligar
- **THEN** o sistema nega a ação e a interface não oferece os botões de alteração

### Requirement: Experiência guiada e compreensível
A interface MUST usar linguagem do cliente ("canal", "atender", "conversas"), sem termos como bot, webhook ou Linha Aberta como rótulo principal. MUST mostrar o estado de forma visível no detalhe do agente (selo "Atendendo"/"Sem canal") e na lista de agentes; MUST ter estados de carregamento, vazio, erro e sucesso; MUST ser operável por teclado, com rótulos acessíveis e confirmação em diálogo com foco gerenciado; e MUST estar disponível nos idiomas do app. O fluxo de criação de agente MUST oferecer, ao concluir, a escolha "Colocar para atender agora" que leva à seleção do canal, sem impedir pular a etapa.

#### Scenario: Concluir a criação do agente
- **WHEN** o cliente conclui a criação de um agente
- **THEN** a tela final oferece "Colocar para atender agora" e "Fazer isso depois", e o agente sem canal passa a exibir o selo "Sem canal" na lista

#### Scenario: Idioma do app
- **WHEN** o app está em inglês ou espanhol
- **THEN** todos os textos da seção, confirmações e erros aparecem no idioma escolhido
