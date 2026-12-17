# agent-team-guide Specification

## Purpose
Guia "Time de Atendentes de IA": ensina o cliente a dividir um atendente que sabe de tudo em um atendente de Recepção (triagem) e atendentes especializados, ligados pela transferência entre atendentes da função Recepção, para reduzir respostas inventadas causadas por base de conhecimento misturada. O guia existe no app, para clientes, e na LP, para quem quer conhecer.

## Requirements

### Requirement: Página do guia no app
O sistema SHALL servir o guia em `/app/guia/time-de-atendentes`, dentro do shell do app e visível a todos os papéis (inclusive somente leitura), sem chamar o backend. A página SHALL conter, nesta ordem: o mapa de roteamento (cliente, GPTThink, Atendente Triagem, atendentes secundários e consultor humano), "por que um atendente só se perde" com a comparação antes/depois, atendente principal × atendentes secundários, passo a passo, modelos de treinamento para copiar, conversa de exemplo e perguntas frequentes. Um índice de âncoras no topo SHALL levar a cada seção. O exemplo SHALL ser o de uma agência de viagens com três áreas (Vendas, Suporte e Financeiro), as mesmas que a função Recepção sabe encaminhar.

#### Scenario: Qualquer papel acessa
- **WHEN** um usuário somente leitura abre `/app/guia/time-de-atendentes`
- **THEN** o guia aparece completo, sem erro de permissão

#### Scenario: Âncora do índice
- **WHEN** o usuário aciona "Passo a passo" no índice
- **THEN** a página rola até a seção do passo a passo

### Requirement: Página pública do guia na LP
O sistema SHALL servir o mesmo guia sem exigir sessão em `/lp/guia-time-de-atendentes` (pt-BR), `/lp/guia-time-de-atendentes/en` e `/lp/guia-time-de-atendentes/es`. Qualquer outro valor no segmento de idioma, inclusive `pt-BR`, SHALL responder 404. A página SHALL NOT depender do Bitrix24 nem do backend, SHALL declarar o idioma no próprio conteúdo (`lang`), SHALL oferecer links para as três versões marcando a atual, SHALL ter título, descrição, canonical e `hreflang` por idioma, e SHALL terminar com a chamada para instalar o GPTThink no Market do Bitrix24. A página SHALL NOT exibir preços, planos nem valores de créditos. A LP atual do GPTThink SHALL ter um link para o guia no idioma da página.

#### Scenario: Idioma suportado
- **WHEN** um visitante abre `/lp/guia-time-de-atendentes/es`
- **THEN** o guia aparece em espanhol, sem login, com `lang` espanhol

#### Scenario: Português na URL base
- **WHEN** um visitante abre `/lp/guia-time-de-atendentes`
- **THEN** o guia aparece em português

#### Scenario: Idioma inexistente
- **WHEN** um visitante abre `/lp/guia-time-de-atendentes/fr` ou `/lp/guia-time-de-atendentes/pt-BR`
- **THEN** a resposta é 404

#### Scenario: Chamada para instalar
- **WHEN** o visitante chega ao fim da página
- **THEN** há um botão Instalar que leva ao Market do Bitrix24

#### Scenario: Link a partir da LP
- **WHEN** o visitante está na LP em inglês
- **THEN** existe um link para `/lp/guia-time-de-atendentes/en`

### Requirement: Idiomas e nomes de interface
O conteúdo do guia SHALL existir em pt-BR, en e es, com cobertura completa: nenhuma chave de um idioma pode faltar nos outros. No app, o guia SHALL seguir o idioma escolhido pelo usuário. Os nomes de telas, abas e botões citados no passo a passo SHALL ser os mesmos exibidos pelo app no idioma da página. Os exemplos (destinos, modelos de treinamento) SHALL ser adaptados a cada idioma, mantendo a mesma estrutura de uma agência com três áreas.

#### Scenario: Idioma do usuário
- **WHEN** um usuário com o app em inglês abre o guia
- **THEN** todo o texto do guia aparece em inglês

#### Scenario: Nome de tela igual ao do app
- **WHEN** o guia em espanhol cita a aba Treinamentos ou o botão para colocar o atendente no canal
- **THEN** o nome citado é o mesmo que o app mostra, em espanhol, nessa tela

#### Scenario: Cobertura entre idiomas
- **WHEN** os dicionários do guia são comparados
- **THEN** os três têm exatamente as mesmas chaves

### Requirement: Passo a passo fiel ao produto
O passo a passo SHALL descrever apenas o que o GPTThink faz hoje, com os nomes que o app mostra: criar um atendente por área em **Novo atendente** (cada um com o seu treinamento, só do seu assunto, na aba **Treinamentos**); criar o atendente de Recepção com a função **Recepção** e escolher, na aba **Função**, qual atendente atende cada área; colocar só a Recepção para atender pela faixa **Canal de atendimento** (**Colocar para atender**); usar, nas **Intenções**, a ação **Transferir para atendente** quando a conversa deve passar para uma pessoa; e testar como cliente. O guia SHALL NOT citar telas, abas ou campos que o app não tem (como uma aba própria de regras de transferência, a opção de devolver a conversa ao terminar escolhida pelo cliente, "Bots" ou "Perfil e Trabalho") nem afirmar limites de bots do Bitrix24. O guia SHALL dizer que a conversa passa de um atendente para o outro conforme as regras da função e que o cliente escolhe apenas o atendente de destino de cada área.

#### Scenario: Só nomes que existem
- **WHEN** o guia é exibido em qualquer idioma
- **THEN** cada tela, aba, botão ou campo citado no passo a passo existe no app com esse nome, no idioma da página

#### Scenario: Sem telas do GPTMaker
- **WHEN** o passo a passo é lido do início ao fim
- **THEN** não aparece "Regras de transferência", "Devolver ao finalizar", "Bots" nem "Perfil e Trabalho"

#### Scenario: Só a Recepção no canal
- **WHEN** o cliente segue o passo de colocar o time para atender
- **THEN** o guia manda colocar apenas o atendente de Recepção no canal e deixar os demais sem canal

### Requirement: Modelos de treinamento para copiar
O guia SHALL listar um modelo de texto de treinamento para cada atendente de área (Vendas, Suporte e Financeiro), cada um com o contador "N de L caracteres" (L é o limite do texto de treinamento do app, 1028) e o botão "Copiar texto". Os modelos SHALL mostrar o que pertence a cada área e o que o atendente deve encaminhar em vez de responder. Acionar o botão SHALL copiar exatamente o texto exibido e o rótulo SHALL mudar para "Copiado" por instantes. Se a cópia for recusada pelo navegador, o rótulo SHALL pedir para selecionar e copiar o texto. Todo modelo SHALL ter no máximo 1028 caracteres em cada idioma.

#### Scenario: Copiar
- **WHEN** o usuário aciona "Copiar texto" no modelo do atendente de Suporte
- **THEN** o texto vai para a área de transferência e o botão mostra "Copiado"

#### Scenario: Cópia recusada
- **WHEN** o navegador recusa o acesso à área de transferência
- **THEN** o botão pede para selecionar e copiar o texto manualmente

#### Scenario: Limite dos modelos
- **WHEN** o guia é exibido em qualquer idioma
- **THEN** nenhum modelo mostra mais de 1028 caracteres no contador

### Requirement: Mapa de roteamento acessível
O mapa SHALL mostrar o fluxo cliente, GPTThink e Atendente Triagem, com um ramo para cada atendente secundário e um para o consultor humano, distinguindo a passagem para outro atendente de IA da passagem para uma pessoa (legenda). O mapa SHALL ter descrição textual equivalente para leitores de tela, SHALL se ajustar a telas estreitas sem rolagem horizontal e SHALL NOT animar quando o usuário prefere movimento reduzido, exibindo o mesmo diagrama estático.

#### Scenario: Movimento reduzido
- **WHEN** o usuário tem a preferência de movimento reduzido ativada
- **THEN** o mapa aparece completo e sem animação

#### Scenario: Tela estreita
- **WHEN** a página é aberta em uma tela de 360 px de largura
- **THEN** o mapa cabe na largura, sem rolagem horizontal

### Requirement: Entrada pelo modal de alucinação
Na análise de alucinação, cada achado cuja causa seja base conflitante (`CONFLICTING_BASE`) SHALL mostrar um link para o guia, com o texto de que misturar muitos assuntos em um atendente aumenta o risco, abrindo `/app/guia/time-de-atendentes` em nova aba para não perder a análise. Achados de outras causas SHALL NOT mostrar o link.

#### Scenario: Causa base conflitante
- **WHEN** a análise devolve um achado com causa base conflitante
- **THEN** o achado mostra o link "Ver o guia: time de atendentes" e acioná-lo abre o guia em nova aba

#### Scenario: Outra causa
- **WHEN** o achado tem causa de comportamento permissivo
- **THEN** o achado não mostra o link do guia

### Requirement: Entrada pela tela de treinamento
Na tela de treinamento do agente, quando o agente já tem 20 treinamentos ou mais, a tela SHALL exibir um aviso discreto sugerindo dividir o atendente em um time, com link para o guia. Abaixo disso o aviso SHALL NOT aparecer. O aviso SHALL poder ser dispensado e, dispensado, SHALL NOT voltar naquele navegador para aquele agente.

#### Scenario: Base grande
- **WHEN** o agente tem 25 treinamentos
- **THEN** a tela mostra o aviso com o link do guia

#### Scenario: Base pequena
- **WHEN** o agente tem 8 treinamentos
- **THEN** nenhum aviso aparece

#### Scenario: Aviso dispensado
- **WHEN** o usuário dispensa o aviso e recarrega a página
- **THEN** o aviso não reaparece para esse agente

### Requirement: Entrada pela página de Ajuda
A página Ajuda SHALL listar o guia em um cartão, acima do bloco de suporte, com título, uma frase e um botão que leva a `/app/guia/time-de-atendentes`. O cartão SHALL aparecer para todos os papéis e SHALL seguir o idioma do usuário.

#### Scenario: Cartão na Ajuda
- **WHEN** o usuário abre a Ajuda
- **THEN** há um cartão do guia e acioná-lo abre a página do guia

### Requirement: Banner na tela inicial
A tela inicial de agentes (`/app`, que é a lista de atendentes) SHALL exibir um banner de destaque com título, uma frase e um botão que leva a `/app/guia/time-de-atendentes`, para todos os papéis e no idioma do usuário, inclusive quando o tenant ainda não tem nenhum agente. O banner SHALL poder ser fechado e, fechado, SHALL NOT voltar naquele navegador.

#### Scenario: Banner visível
- **WHEN** o usuário abre a tela inicial de agentes
- **THEN** o banner aparece e o botão "Abrir o guia" leva ao guia

#### Scenario: Sem agentes
- **WHEN** o tenant não tem agentes
- **THEN** o banner aparece mesmo assim

#### Scenario: Banner fechado
- **WHEN** o usuário fecha o banner e recarrega a página
- **THEN** o banner não reaparece

### Requirement: Botão fixo do guia na tela inicial
O cabeçalho da tela inicial de agentes SHALL ter sempre um botão "Guia do time de atendentes" que leva a `/app/guia/time-de-atendentes`, ao lado de "Novo atendente", para todos os papéis. O botão SHALL NOT depender do banner: fechar o banner não o esconde.

#### Scenario: Banner fechado
- **WHEN** o usuário fechou o banner
- **THEN** o botão do guia continua no cabeçalho e leva ao guia

### Requirement: Sem entradas fora do combinado
O guia SHALL NOT ter item próprio no menu lateral do app. Os pontos de entrada no app SHALL ser apenas os descritos nesta spec.

#### Scenario: Menu lateral
- **WHEN** o usuário olha o menu lateral
- **THEN** não há item do guia
