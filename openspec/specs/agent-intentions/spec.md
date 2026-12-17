# agent-intentions Specification

## Purpose
Intenções do agente: ações que ele executa durante a conversa, no Bitrix24 ou na API do cliente.

## Requirements

### Requirement: Cadastro de intenção
O sistema MUST permitir que o administrador do app cadastre intenções em um agente: a descrição do que o cliente final quer (quando o agente deve usar a intenção), os campos que o agente deve coletar na conversa (opcionais; cada um com nome, descrição opcional — sem ela o nome orienta o agente —, tipo `STRING` | `URL` | `DATE_TIME` | `DATE` | `NUMBER` | `BOOLEAN` e obrigatoriedade) e a chamada a ser feita (`GET` ou `POST`, URL, cabeçalhos, parâmetros e corpo, com geração automática opcional de parâmetros e corpo pelo agente). A intenção MUST ser criada no GPTMaker (`POST /agent/{id}/intentions`) e registrada localmente; o registro local é a fonte da verdade da tela. O nome da intenção MUST ter no máximo 255 caracteres e o "quando usar", no máximo 512.

#### Scenario: Intenção criada
- **WHEN** o administrador salva uma intenção válida em um agente do tenant
- **THEN** o sistema cria a intenção no GPTMaker, registra localmente com o id do GPTMaker e a exibe na lista do agente

#### Scenario: Campo citado na URL ou no corpo
- **WHEN** a URL, um parâmetro ou o corpo citam `{campo}` que não está entre os campos a coletar
- **THEN** o sistema recusa com erro de validação apontando o campo desconhecido, sem chamar o GPTMaker

#### Scenario: Descrição repetida
- **WHEN** o administrador cadastra no mesmo agente uma intenção com a mesma descrição de outra existente
- **THEN** o sistema recusa com erro de validação (a descrição identifica a intenção para o agente e para localizar o id no GPTMaker)

#### Scenario: GPTMaker recusa ou está fora
- **WHEN** a criação no GPTMaker falha
- **THEN** nada fica registrado localmente e o administrador recebe erro recuperável com o identificador para o suporte

### Requirement: Edição e remoção de intenção
O sistema MUST permitir editar e remover intenções, refletindo no GPTMaker (`PUT /intention/{id}`, `DELETE /intention/{id}`). Intenção já ausente no GPTMaker MUST contar como removida.

#### Scenario: Editar intenção
- **WHEN** o administrador altera uma intenção
- **THEN** o sistema atualiza o GPTMaker e o registro local

#### Scenario: Remover intenção
- **WHEN** o administrador remove uma intenção
- **THEN** o sistema remove no GPTMaker e marca o registro local como removido

#### Scenario: Agente removido
- **WHEN** o agente é removido
- **THEN** as intenções dele são marcadas como removidas localmente

### Requirement: Segredos nos cabeçalhos
Valores de cabeçalhos (tipicamente chaves de API do cliente) MUST ser cifrados no registro local e MUST NOT voltar ao navegador: a tela mostra apenas que há valor configurado, e manter o valor na edição não exige digitá-lo de novo.

#### Scenario: Editar intenção com cabeçalho secreto
- **WHEN** o administrador edita uma intenção sem alterar o valor de um cabeçalho
- **THEN** o sistema mantém o valor gravado e o reenvia ao GPTMaker

### Requirement: Isolamento e permissão
Intenções MUST pertencer a um agente do tenant da sessão e só o administrador do app MUST criar, editar ou remover. Intenções não têm limite por plano; o consumo de créditos das conversas que as usam é cobrado pelo débito por resposta e pela reconciliação diária.

#### Scenario: Agente de outro tenant
- **WHEN** a requisição cita um agente que não é do tenant da sessão
- **THEN** o sistema responde como agente inexistente

### Requirement: Intenção com ações no Bitrix24
O sistema MUST permitir intenções do tipo "Ação no Bitrix24": em vez de uma API do cliente, a intenção executa no portal do tenant as mesmas ações dos gatilhos (criar lead, criar ou atualizar negócio, comentário na timeline, tarefa, processo de negócio), com o token do portal guardado pela plataforma, sem o cliente informar URL nem chave. Os textos das ações MUST aceitar os campos coletados pelo agente (`{{fields.<campo>}}`) além das variáveis dos gatilhos. No GPTMaker, a intenção aponta para um endpoint do app autenticado por um token próprio da intenção; o app executa as ações na hora e devolve ao agente um resultado em texto e JSON para ele responder ao cliente.

#### Scenario: Intenção cria lead durante a conversa
- **WHEN** o agente usa uma intenção Bitrix configurada para criar lead e o GPTMaker chama o endpoint com os campos coletados
- **THEN** o app cria o lead no portal do tenant com os campos preenchidos e responde ao GPTMaker que o lead foi criado, com o id

#### Scenario: Ação que depende do diálogo
- **WHEN** a ação precisa da entidade do CRM do atendimento (comentário na timeline, negócio do cliente) e a chamada identifica o chat
- **THEN** o app localiza o diálogo do Bitrix pelo chat do GPTMaker e usa a entidade vinculada a ele

#### Scenario: Transferir para atendente
- **WHEN** a intenção inclui a ação de transferir (operador livre da Linha Aberta ou usuário escolhido) e a chamada identifica a conversa
- **THEN** o app agenda a transferência, o agente responde ao cliente e, logo depois que a resposta é entregue, o diálogo passa para o atendente e o agente para de responder nele

#### Scenario: Chamada inválida ou portal indisponível
- **WHEN** o token não confere, a intenção está desativada ou removida, ou o portal está suspenso, desinstalado ou sem credencial
- **THEN** o app não executa nenhuma ação e responde com erro (token inválido) ou com uma mensagem para o agente explicar que não foi possível agora

#### Scenario: Chamada repetida
- **WHEN** o GPTMaker repete a mesma chamada (mesma intenção, chat e campos) em poucos minutos
- **THEN** o app devolve o resultado da primeira execução sem executar as ações de novo

#### Scenario: Histórico
- **WHEN** o administrador abre o histórico da intenção
- **THEN** o sistema mostra as execuções recentes com campos recebidos, resultado ou erro

### Requirement: Criar item de SPA pela intenção
A intenção "Ação no Bitrix24" MUST suportar a ação "Criar item de SPA": cria um item no processo inteligente informado (`entityTypeId`), no funil e etapa informados, com o título e os campos mapeados, e devolve ao agente o id do item. Para um campo do tipo lista, o app MUST enviar o id do item da lista: primeiro pela ligação informada na ação; sem ela, pelo item cujo valor ou id externo coincide com o texto (sem diferenciar maiúsculas). Valor vazio MUST ficar de fora do item. Valor de lista sem correspondência MUST ficar de fora, com o item criado assim mesmo e um aviso no resultado da ação.

#### Scenario: Chamado criado no SPA
- **WHEN** o agente usa "Abrir chamado" com prioridade `HIGH` e o problema relatado, e a ação mapeia Prioridade para um campo lista ligado a `HIGH → 103`
- **THEN** o app cria o item no SPA com a prioridade `103` e os demais campos, e responde ao agente com o id do item

#### Scenario: Prioridade fora da lista
- **WHEN** o agente envia a prioridade `ALTA`, que não corresponde a nenhum item da lista
- **THEN** o item é criado sem a prioridade e o resultado da ação traz o aviso

#### Scenario: SPA inexistente ou sem permissão
- **WHEN** o Bitrix24 recusa a criação (SPA removido, etapa inválida, sem permissão)
- **THEN** a ação falha com a mensagem do Bitrix24 e os passos seguintes da intenção continuam

### Requirement: Chat e sessão da Linha Aberta nas ações
Os textos das ações MUST aceitar `{{dialog.chatId}}`, o id numérico do chat da Linha Aberta (`9498` para o diálogo `chat9498`), e `{{dialog.sessionId}}`, o id da sessão atual da Linha Aberta daquele chat. `{{dialog.id}}` MUST continuar sendo o diálogo com o prefixo (`chat9498`). Sem diálogo identificado, as três variáveis MUST ficar vazias. A sessão MUST ser lida do Bitrix24 só quando alguma ação da execução a usar.

#### Scenario: Chat e diálogo no chamado
- **WHEN** a conversa é o diálogo `chat9498` e a ação grava `{{dialog.chatId}}` e `{{dialog.id}}`
- **THEN** os campos recebem `9498` e `chat9498`

#### Scenario: Sessão da Linha Aberta
- **WHEN** a ação grava `{{dialog.sessionId}}` numa conversa cuja sessão atual é `1932`
- **THEN** o campo recebe `1932`

#### Scenario: Conversa sem diálogo identificado
- **WHEN** a chamada da intenção não identifica o diálogo do Bitrix24
- **THEN** as variáveis do diálogo ficam vazias e os campos correspondentes ficam de fora do item

### Requirement: Intenções gerenciadas pela função
Intenções geradas pela compilação da função do agente (spec agent-function-configuration) MUST ser marcadas como gerenciadas. Intenções gerenciadas MUST aparecer na lista do agente identificadas como da função, MUST NOT ser editadas nem removidas pela tela de intenções e MUST ser criadas, atualizadas e removidas só pela publicação da função. As intenções cadastradas pelo administrador continuam com as regras atuais e MUST NOT usar a mesma descrição de uma intenção gerenciada do agente.

#### Scenario: Editar intenção gerenciada
- **WHEN** o administrador tenta editar ou remover pela tela de intenções a intenção "Registrar dúvida" gerada pela função
- **THEN** o sistema recusa e orienta a alterar pelo formulário da função

#### Scenario: Publicação atualiza intenção gerenciada
- **WHEN** o cliente muda as perguntas de qualificação do agente SDR e publica
- **THEN** a intenção de qualificação é atualizada no GPTMaker com os novos campos, sem criar uma intenção nova

#### Scenario: Descrição em conflito
- **WHEN** o administrador cadastra uma intenção com a mesma descrição de uma intenção gerenciada do agente
- **THEN** o sistema recusa com erro de validação
