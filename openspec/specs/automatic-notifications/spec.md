# automatic-notifications Specification

## Purpose
Define os avisos automáticos enviados aos portais (ativação do trial e vencimento da fatura): regras globais com texto e prazo configuráveis pelo time no backoffice, desativação por portal e garantia de envio único por regra.

## Requirements

### Requirement: Regras de aviso configuráveis no backoffice
O sistema MUST manter regras de aviso automático globais, cada uma com tipo (`TRIAL_ACTIVATION` ou `INVOICE_DUE`), quantidade de dias, textos por idioma (pt-BR obrigatório, en e es opcionais) e estado ativa/inativa. O operador do backoffice MUST poder criar, editar, ativar, desativar e excluir regras, sem deploy, e cada alteração MUST ser auditada. Pode haver qualquer número de regras por tipo (por exemplo, um primeiro e um segundo aviso de vencimento), desde que não haja duas regras do mesmo tipo com o mesmo número de dias. A regra de vencimento MUST ter pelo menos 1 dia; a de ativação do trial aceita 0.

#### Scenario: Time cria o segundo aviso de vencimento
- **WHEN** o operador cadastra uma regra `INVOICE_DUE` de 1 dia, já existindo uma de 5 dias
- **THEN** as duas regras ficam ativas e os portais passam a receber os dois avisos

#### Scenario: Dias repetidos no mesmo tipo
- **WHEN** o operador tenta cadastrar uma segunda regra `INVOICE_DUE` de 5 dias
- **THEN** o cadastro é recusado como conflito e nenhuma regra é criada

#### Scenario: Vencimento sem antecedência
- **WHEN** o operador cadastra ou edita uma regra de vencimento com 0 dia
- **THEN** a alteração é recusada com erro de validação

#### Scenario: Texto sem versão pt-BR
- **WHEN** o operador salva uma regra sem o texto em pt-BR
- **THEN** o cadastro é recusado com erro de validação

#### Scenario: Edição auditada
- **WHEN** o operador altera o texto ou os dias de uma regra
- **THEN** a alteração é registrada na auditoria do backoffice com o id da regra e o operador, sem o texto da mensagem

### Requirement: Perfil para alterar as regras
Qualquer operador do backoffice MUST poder consultar as regras e o estado delas em cada portal. Criar, editar, excluir, ativar/desativar regras e ligar/desligar uma regra em um portal MUST exigir o perfil de administrador do backoffice.

#### Scenario: Suporte só consulta
- **WHEN** um operador sem perfil de administrador tenta criar, editar, excluir ou desativar uma regra
- **THEN** a ação é recusada por falta de permissão e nada muda

#### Scenario: Suporte vê o estado por portal
- **WHEN** um operador sem perfil de administrador abre a lista de regras de um portal
- **THEN** vê cada regra com o estado efetivo

### Requirement: Texto com marcadores e idioma do portal
O texto de cada regra MUST aceitar os marcadores `{{dias}}`, `{{data}}` e `{{portal}}`, substituídos no envio. `{{dias}}` MUST sair já com a unidade no idioma do aviso ("3 dias", "1 day") e refletir os dias que faltam de fato, não os da regra. Na regra de ativação do trial só `{{portal}}` MUST ser aceito. O aviso MUST sair no idioma do portal, com queda para pt-BR quando a regra não tiver o idioma, e `{{data}}` MUST ser formatada nesse idioma. O sistema MUST recusar, ao salvar, texto com marcador desconhecido.

#### Scenario: Aviso em espanhol
- **WHEN** a regra tem texto em es e o portal tem `locale = es`
- **THEN** o aviso enviado está em espanhol, com a data formatada em espanhol

#### Scenario: Idioma sem texto
- **WHEN** o portal tem `locale = en` e a regra só tem pt-BR
- **THEN** o aviso é enviado em pt-BR

#### Scenario: Marcador desconhecido
- **WHEN** o operador salva um texto com `{{foo}}`
- **THEN** o cadastro é recusado indicando o marcador inválido

#### Scenario: Dias com unidade
- **WHEN** o aviso de vencimento é enviado a 1 dia do fim e a 3 dias do fim
- **THEN** `{{dias}}` aparece como "1 dia" e "3 dias" (ou na forma do idioma do aviso)

#### Scenario: Marcador de vencimento na ativação do trial
- **WHEN** o operador salva uma regra de ativação do trial com `{{data}}` ou `{{dias}}`
- **THEN** o cadastro é recusado indicando o marcador inválido

### Requirement: Aviso para ativar o trial
O sistema MUST enviar o aviso de uma regra `TRIAL_ACTIVATION` ao portal `ACTIVE` que não tem assinatura nem trial registrados e está instalado há pelo menos o número de dias da regra. O portal MUST receber cada regra de ativação no máximo uma vez. Portal que ativa o trial (ou assina) antes do prazo MUST NOT receber o aviso, e portal desinstalado ou suspenso MUST NOT receber.

#### Scenario: Portal sem trial passa do prazo
- **WHEN** existe uma regra `TRIAL_ACTIVATION` de 2 dias e um portal ativo foi instalado há 2 dias sem assinatura
- **THEN** o portal recebe o aviso para ativar o trial

#### Scenario: Portal que já ativou o trial
- **WHEN** o portal ativou o trial antes de completar os dias da regra
- **THEN** nenhum aviso de ativação é enviado a ele

#### Scenario: Aviso não se repete
- **WHEN** o portal já recebeu a regra e o agendamento roda de novo
- **THEN** nenhum novo aviso é criado para essa regra

#### Scenario: Regra criada depois da instalação
- **WHEN** o operador cadastra uma regra de 3 dias e há portais instalados há mais de 3 dias sem trial
- **THEN** esses portais recebem o aviso uma vez, na próxima execução

### Requirement: Aviso de vencimento da fatura
O sistema MUST enviar o aviso de uma regra `INVOICE_DUE` ao portal com assinatura `manual` ou Stripe em situação `active` ou `trialing` cujo fim do período atual falte o número de dias da regra ou menos. O prazo MUST ser calculado pelo sistema a partir do fim do período vigente, sem depender de evento da plataforma. O portal MUST receber cada regra no máximo uma vez por período; ao renovar, o novo período volta a ser elegível. Quando mais de uma regra de vencimento já cobre o portal, somente a de menor prazo MUST ser enviada, para que os avisos de prazos diferentes não cheguem juntos. Assinatura cancelada, expirada ou com cancelamento agendado MUST NOT receber o aviso.

#### Scenario: Primeiro e segundo aviso
- **WHEN** existem regras de 5 e de 1 dia e o período de um portal termina em 5 dias
- **THEN** o portal recebe o aviso da regra de 5 dias e, quando faltar 1 dia, o da regra de 1 dia

#### Scenario: Assinatura Stripe
- **WHEN** o portal tem assinatura Stripe ativa e o período termina dentro do prazo da regra
- **THEN** o portal recebe o aviso, igual ao de assinatura manual

#### Scenario: Regra de prazo maior criada tarde
- **WHEN** faltam 2 dias para o fim do período e existem regras de 5 e de 1 dia
- **THEN** o portal recebe de imediato o aviso da regra de 5 dias (uma única vez, mesmo com o prazo já passado) e, quando faltar 1 dia, o da regra de 1 dia

#### Scenario: Duas regras cobrindo o portal
- **WHEN** existem regras de 3 e de 1 dia e o período de um portal ainda não avisado termina em menos de 1 dia
- **THEN** o portal recebe só o aviso da regra de 1 dia

#### Scenario: Renovação
- **WHEN** o período é renovado e o novo fim cai dentro do prazo da regra
- **THEN** o portal volta a receber o aviso do novo período

#### Scenario: Assinatura com cancelamento agendado
- **WHEN** a assinatura tem cancelamento agendado
- **THEN** nenhum aviso de vencimento é enviado

### Requirement: Desativar regra em um portal
O operador do backoffice MUST poder desativar uma regra para um portal específico e reativá-la, sem alterar a regra global nem os outros portais. Regra desativada no portal MUST NOT gerar aviso novo para ele; a desativação MUST ser auditada. Reativar não reenvia avisos cujo prazo já passou para um período que o portal já recebeu.

#### Scenario: Portal com aviso desligado
- **WHEN** o operador desativa a regra de vencimento de 5 dias para um portal
- **THEN** esse portal não recebe o aviso dessa regra, e os demais portais continuam recebendo

#### Scenario: Reativação
- **WHEN** o operador reativa a regra no portal antes do fim do período
- **THEN** o portal passa a ser elegível ao aviso na próxima execução

#### Scenario: Consulta das regras do portal
- **WHEN** o operador abre o portal no backoffice
- **THEN** vê cada regra com o estado efetivo (ativa, desativada globalmente ou desativada neste portal)

### Requirement: Envio e destinatários
O aviso automático MUST ser entregue pelo mesmo mecanismo dos demais avisos do app (destinatários configurados pelo administrador ou, sem eles, os administradores do portal; retentativa em falha transitória; sem duplicar quem já recebeu). A avaliação das regras MUST rodar periodicamente sem ação do operador e MUST ser segura contra execuções simultâneas.

#### Scenario: Destinatários do portal
- **WHEN** o aviso é gerado e o portal tem destinatários configurados
- **THEN** só eles recebem o aviso no Bitrix24

#### Scenario: Duas execuções ao mesmo tempo
- **WHEN** dois workers avaliam as regras ao mesmo tempo
- **THEN** cada portal recebe cada aviso uma única vez

#### Scenario: Regra desativada globalmente
- **WHEN** o operador desativa uma regra global
- **THEN** nenhum portal recebe novos avisos dela
