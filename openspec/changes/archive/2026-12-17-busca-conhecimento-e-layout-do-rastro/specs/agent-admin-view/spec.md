## ADDED Requirements

### Requirement: Janela do rastro com resumo e motivo da busca vazia
A janela do rastro de uma resposta (portal e backoffice) MUST abrir com um resumo: quantos treinamentos foram usados, quantas ações foram executadas e, quando nenhum treinamento foi usado, o motivo em linguagem simples (a pergunta não se parece com nada na base, com a menor distância encontrada e o limite; o agente não tem base indexada; a busca falhou; não havia texto para buscar). O resumo MUST NOT mostrar texto de cliente nem de treinamento além do que as seções já mostram. Respostas sem o resultado da busca (anteriores ao recurso) MUST abrir sem o motivo, sem erro.

#### Scenario: Resposta sem treinamento por distância
- **WHEN** o operador ou o administrador abre o rastro de uma resposta cujo trecho mais próximo passou do limite
- **THEN** o resumo diz que nenhum treinamento foi próximo o bastante e mostra a menor proximidade e o limite

#### Scenario: Agente sem base indexada
- **WHEN** o rastro tem o motivo `NONE_INDEXED`
- **THEN** o resumo diz que o agente ainda não tem treinamento indexado

#### Scenario: Resposta anterior ao recurso
- **WHEN** o rastro não tem o resultado da busca
- **THEN** o resumo mostra só as contagens, sem motivo

### Requirement: Layout da janela do rastro
A janela do rastro MUST usar uma largura maior que a de um modal comum, organizar o conteúdo em seções (resumo, treinamentos usados, ações executadas e, só no backoffice, prompt enviado), manter o prompt recolhido por padrão e permitir copiar os blocos longos (prompt, argumentos, retorno). Blocos longos MUST rolar dentro da própria seção, sem rolar a janela inteira. O prompt enviado MUST continuar visível somente no backoffice.

#### Scenario: Copiar um bloco
- **WHEN** o usuário aciona "Copiar" num bloco de argumentos, retorno ou prompt
- **THEN** o texto do bloco vai para a área de transferência e a tela confirma

#### Scenario: Bloco longo
- **WHEN** um retorno de ferramenta tem muitas linhas
- **THEN** o bloco rola sozinho e o restante da janela continua parado

#### Scenario: Portal do cliente
- **WHEN** o administrador do portal abre o rastro
- **THEN** a janela mostra resumo, treinamentos e ações, sem a seção de prompt
