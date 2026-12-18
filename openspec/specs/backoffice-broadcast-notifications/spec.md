# backoffice-broadcast-notifications Specification

## Purpose
Permite que operadores do backoffice escrevam uma notificação e a disparem para um ou mais portais, escolhidos por filtro ou à mão, com texto por idioma, histórico e auditoria.

## Requirements

### Requirement: Composição da campanha
O operador SHALL compor a campanha com um título interno (não enviado ao cliente) e um texto por idioma, sendo o texto em `pt-BR` obrigatório e `en` e `es` opcionais. Cada texto SHALL ter no máximo 1000 caracteres.

#### Scenario: Só pt-BR preenchido
- **WHEN** o operador informa apenas o texto em pt-BR
- **THEN** a campanha é aceita

#### Scenario: Sem texto em pt-BR
- **WHEN** o operador tenta enviar sem o texto em pt-BR
- **THEN** o envio é recusado com erro de validação e nada é enfileirado

#### Scenario: Texto acima do limite
- **WHEN** algum texto tem mais de 1000 caracteres
- **THEN** o envio é recusado com erro de validação

### Requirement: Texto no idioma do portal
Cada portal SHALL receber o texto do idioma do seu `locale`; sem texto nesse idioma, SHALL receber o texto em `pt-BR`. A mensagem SHALL ser enviada exatamente como o operador a escreveu, sem o prefixo `ThinkFlow AI:` usado nos avisos automáticos.

#### Scenario: Portal em inglês com tradução
- **WHEN** o portal tem `locale = en` e a campanha tem texto em inglês
- **THEN** o portal recebe o texto em inglês

#### Scenario: Portal em espanhol sem tradução
- **WHEN** o portal tem `locale = es` e a campanha não tem texto em espanhol
- **THEN** o portal recebe o texto em pt-BR

### Requirement: Público por filtro
O operador SHALL poder definir o público por filtros combináveis (E lógico), sempre restritos a portais `ACTIVE`: trial não ativado, status da assinatura (um ou mais), saldo total zerado, sem agente ativo, sem mensagens há N dias (ou nunca) e idioma. "Trial não ativado" SHALL significar portal sem registro de assinatura, e o filtro SHALL aceitar "instalado há pelo menos N dias".

#### Scenario: Instalou e não ativou o trial
- **WHEN** o operador aplica "trial não ativado" e há um portal ativo sem assinatura registrada e um com assinatura `trialing`
- **THEN** só o primeiro entra no público

#### Scenario: Instalação recente excluída
- **WHEN** o filtro "trial não ativado" exige instalação há pelo menos 1 dia e o portal foi instalado há 2 horas
- **THEN** o portal não entra no público

#### Scenario: Portais inativos fora do filtro
- **WHEN** o público é definido por filtro
- **THEN** portais suspensos, com erro de autenticação ou desinstalados não entram

### Requirement: Seleção manual de portais
O operador SHALL poder buscar portais por domínio ou código e marcá-los à mão (um ou vários), e SHALL poder ajustar a lista obtida por filtro marcando ou desmarcando portais antes do envio. Na seleção manual, qualquer portal não desinstalado SHALL poder ser escolhido.

#### Scenario: Um único portal
- **WHEN** o operador busca um domínio e marca somente esse portal
- **THEN** a campanha é enviada para esse portal e para nenhum outro

#### Scenario: Ajuste da lista do filtro
- **WHEN** o operador aplica um filtro, desmarca dois portais e confirma
- **THEN** a campanha é enviada apenas aos portais que permaneceram marcados

#### Scenario: Portal desinstalado
- **WHEN** o envio inclui um portal desinstalado
- **THEN** o envio é recusado com erro que identifica o portal

### Requirement: Pré-visualização e confirmação
Antes do envio, o sistema SHALL mostrar a quantidade e a lista dos portais do público, com domínio, código, idioma, data de instalação e status da assinatura (ou "nenhuma"), e SHALL exigir confirmação explícita do operador. A pré-visualização SHALL estar disponível a todos os operadores.

#### Scenario: Resumo antes de enviar
- **WHEN** o operador define o público
- **THEN** a tela mostra o total de portais e a lista, e o envio só ocorre após confirmação

### Requirement: Autorização e auditoria do disparo
Somente operadores com papel ADMIN SHALL disparar campanhas. Todo disparo SHALL ser registrado na auditoria com operador, textos, total de portais e filtro de partida.

#### Scenario: Operador sem papel ADMIN
- **WHEN** um operador sem papel ADMIN tenta disparar
- **THEN** a requisição é recusada e nada é enfileirado

#### Scenario: Disparo auditado
- **WHEN** um ADMIN dispara uma campanha
- **THEN** existe um registro de auditoria com o operador, o total de portais e os textos

### Requirement: Idempotência do disparo
Cada disparo SHALL carregar uma chave de idempotência; repetir a mesma chave SHALL devolver a campanha já criada sem enfileirar novamente. Um portal SHALL receber no máximo uma vez a mesma campanha. A campanha SHALL ter no máximo 500 portais.

#### Scenario: Duplo clique
- **WHEN** o mesmo disparo chega duas vezes com a mesma chave
- **THEN** só uma campanha existe e cada portal tem uma única notificação

#### Scenario: Público acima do limite
- **WHEN** o envio traz mais de 500 portais
- **THEN** o envio é recusado com erro de validação

### Requirement: Entrega pela fila de avisos
A campanha SHALL ser entregue pela fila de avisos do app, aos mesmos destinatários que os avisos do sistema recebem (os escolhidos pelo administrador do portal que estão ativos; sem nenhum, os administradores e quem instalou o app). Os avisos urgentes (créditos e pagamento) SHALL ter prioridade sobre as campanhas, que SHALL ocupar apenas parte de cada lote de envio.

#### Scenario: Portal sem destinatários configurados
- **WHEN** o portal nunca configurou destinatários
- **THEN** a campanha vai aos administradores vistos e a quem instalou o app

#### Scenario: Aviso urgente durante campanha grande
- **WHEN** há centenas de linhas de campanha pendentes e surge um aviso de créditos zerados
- **THEN** o aviso de créditos é enviado no próximo lote, sem esperar a campanha terminar

#### Scenario: Portal inalcançável
- **WHEN** o portal está desinstalado ou não tem destinatário ativo
- **THEN** a linha do portal termina como falha, com o motivo, e os demais portais não são afetados

### Requirement: Histórico de campanhas
O sistema SHALL listar as campanhas com operador, data, filtro de partida, total e contagem por situação (enviado, pendente, falha), e SHALL mostrar por portal a situação, as tentativas e o último erro. A lista e o detalhe SHALL estar disponíveis a todos os operadores. O envio real SHALL ser a lista de portais efetivamente enfileirados, mesmo que o operador tenha ajustado a lista do filtro.

#### Scenario: Acompanhar uma campanha
- **WHEN** o operador abre uma campanha com envio em andamento
- **THEN** vê quantos portais já receberam, quantos estão pendentes e quais falharam, com o motivo
