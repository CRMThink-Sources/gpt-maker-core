# agent-response-trace Specification

## Purpose
Guarda, para cada resposta que o motor interno entrega numa conversa real, o que fundamentou a resposta: os trechos da base de conhecimento usados e as ferramentas executadas com seus argumentos e retornos. Serve para o cliente e o suporte entenderem por que o agente respondeu e agiu como agiu, sem expor esse conteúdo em repouso.

## Requirements

### Requirement: Rastro de cada resposta do motor interno
O sistema MUST gravar, para cada resposta que o motor interno entregar numa conversa real, um rastro ligado à mensagem do assistente com: os trechos da base de conhecimento enviados ao modelo e as ferramentas executadas naquela resposta. Cada trecho MUST trazer o treinamento de origem, a distância de similaridade e o texto do trecho. Cada ferramenta MUST trazer a origem (Bitrix24, API do cliente, CRM ou desconhecida), o nome, os argumentos, o retorno, o resultado, a duração e a ordem de execução. O rastro MUST existir também quando a resposta não usou trecho nem ferramenta, para que a ausência de rastro signifique "anterior ao recurso ou já apagado" e não "não usou nada". Respostas do teste do agente MUST NOT gerar rastro. Agente de motor GPTMaker MUST NOT gerar rastro.

#### Scenario: Resposta com conhecimento e ação
- **WHEN** o agente responde usando dois trechos de treinamento e executa a intenção de registrar a qualificação no Bitrix24
- **THEN** o rastro da resposta lista os dois trechos com treinamento e distância e uma ferramenta com origem Bitrix24, argumentos, retorno, resultado e duração

#### Scenario: Resposta sem conhecimento nem ferramenta
- **WHEN** o agente responde sem nenhum trecho relevante e sem chamar ferramenta
- **THEN** existe um rastro da resposta com as duas listas vazias

#### Scenario: Várias ferramentas na mesma resposta
- **WHEN** o modelo chama a consulta ao CRM e depois uma intenção na mesma resposta
- **THEN** o rastro traz as duas, na ordem em que foram executadas

#### Scenario: Teste do agente
- **WHEN** a resposta acontece no chat de teste do agente
- **THEN** nenhum rastro é gravado

#### Scenario: Ferramenta inexistente
- **WHEN** o modelo chama um nome que não é de nenhuma ferramenta do agente
- **THEN** o rastro registra a chamada com origem desconhecida e resultado de ferramenta não encontrada, sem o nome que o modelo escreveu

### Requirement: Conteúdo do rastro cifrado e limitado
Os trechos, os argumentos e os retornos do rastro MUST ser gravados cifrados em repouso e MUST NOT aparecer em logs, métricas nem mensagens de erro. Cada texto MUST ser truncado em um limite fixo, e o rastro MUST indicar quando houve truncamento. O que o rastro guarda MUST NOT incluir tokens de acesso, credenciais do cliente nem cabeçalhos de autenticação da chamada. O registro de metadados das ferramentas (`engine-tool-call-log`) MUST continuar sem argumentos nem retorno.

#### Scenario: Retorno longo
- **WHEN** uma API do cliente devolve um corpo maior que o limite
- **THEN** o rastro guarda o início do retorno e indica que foi truncado

#### Scenario: Conteúdo protegido em repouso
- **WHEN** o rastro é gravado
- **THEN** os trechos, argumentos e retornos ficam cifrados no armazenamento e nenhum deles aparece no log

#### Scenario: Credencial da chamada
- **WHEN** a intenção chama uma API do cliente que exige um token
- **THEN** o token não consta nos argumentos nem no retorno gravados

### Requirement: Gravar o rastro não afeta a resposta
A gravação do rastro MUST NOT atrasar a resposta ao cliente nem fazê-la falhar. Se não puder ser gravado, o sistema MUST seguir com a resposta, registrar o problema em log técnico sem o conteúdo e não repetir a gravação em laço.

#### Scenario: Banco indisponível para o rastro
- **WHEN** a gravação do rastro falha durante uma resposta
- **THEN** a resposta ao cliente é entregue normalmente e o erro fica no log técnico

### Requirement: Vida e isolamento do rastro
O rastro MUST pertencer ao tenant, ao agente e ao diálogo da resposta, e MUST ser apagado junto com a mensagem do assistente a que se liga, no mesmo prazo de retenção do histórico. Toda leitura do rastro MUST carregar o tenant. O rastro de um tenant MUST NOT ser lido em contexto de outro.

#### Scenario: Retenção
- **WHEN** a mensagem do assistente completa o prazo de retenção do histórico e é apagada
- **THEN** o rastro dessa resposta também é apagado

#### Scenario: Isolamento
- **WHEN** dois tenants têm respostas com a mesma chave de mensagem
- **THEN** o rastro de cada um só é lido no contexto do próprio tenant

#### Scenario: Sem retroatividade
- **WHEN** o recurso entra em produção
- **THEN** as respostas anteriores continuam sem rastro e nenhum rastro é inventado para elas
