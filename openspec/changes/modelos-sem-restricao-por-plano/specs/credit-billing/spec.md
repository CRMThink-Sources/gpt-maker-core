## MODIFIED Requirements

### Requirement: Planos
Nome, preço, intervalo e preço no Stripe dos planos MUST vir do SPA de Planos via `crmthink-platform` (`GET /v1/plans`). O sistema MUST manter localmente, por id do plano no SPA, os direitos específicos do GPTMaker: créditos incluídos por ciclo e limites de treinamento; e, para planos `one_time` (pacotes, planos do produto avulso "Créditos GPTMaker"), a quantidade de créditos do pacote. Os modelos de IA MUST NOT variar por plano. Plano sem direitos cadastrados MUST NOT ser exibido ao tenant. O número de agentes não varia por plano (limite fixo por tenant, ver `gptmaker-workspace`) e agentes não são cobrados individualmente. Créditos do cliente MUST equivaler 1:1 a créditos do GPTMaker; a margem comercial fica embutida no preço do plano.

#### Scenario: Plano disponível ao tenant
- **WHEN** o tenant abre a tela de planos
- **THEN** o sistema lista os planos ativos do serviço que têm direitos cadastrados, com créditos, limites e preço

#### Scenario: Plano sem direitos cadastrados
- **WHEN** o serviço retorna um plano sem direitos cadastrados localmente
- **THEN** o plano não é exibido ao tenant e o backoffice sinaliza a pendência

### Requirement: Destinatários de avisos
O sistema MUST oferecer ao tenant uma tela dedicada para configurar os usuários do portal que recebem os avisos do app (consumo 80%/100%, saldo zerado, falha de pagamento, fim de período de assinaturas `manual`). Os avisos MUST ser enviados como notificação do Bitrix via `im.notify.system.add`, uma por destinatário. Sem destinatários configurados, os avisos MUST ir para os administradores do portal.

#### Scenario: Destinatários configurados
- **WHEN** o administrador do tenant seleciona usuários na tela de avisos e um aviso é disparado
- **THEN** cada usuário selecionado recebe a notificação no Bitrix

#### Scenario: Nenhum destinatário configurado
- **WHEN** um aviso é disparado e não há destinatários configurados
- **THEN** a notificação é enviada aos administradores do portal

#### Scenario: Usuário desativado no portal
- **WHEN** um destinatário configurado foi desativado no Bitrix
- **THEN** o envio para ele é ignorado, os demais recebem normalmente e, se nenhum restar, vale a regra dos administradores
