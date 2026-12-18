# engine-tool-call-log Specification

## Purpose

Guarda, por tenant e agente, um registro de cada ferramenta que o motor interno executa numa resposta, para que o suporte saiba se o agente chamou a ferramenta e como ela terminou, sem guardar nada do que o cliente final escreveu nem do que a ferramenta devolveu.

## Requirements

### Requirement: Registro de cada ferramenta executada
O sistema MUST gravar um registro para cada ferramenta que o motor interno executar ao responder, inclusive as que terminam em falha, tempo esgotado, argumento inválido ou ferramenta inexistente. O registro MUST conter o tenant, o agente, a origem da ferramenta (Bitrix24, API do cliente, CRM, MCP ou desconhecida), o nome da ferramenta, o resultado, a duração, a origem da conversa (conversa real ou teste do agente), a chave da mensagem e a data. O nome só MUST ser gravado quando a ferramenta existe (uma intenção ativa do agente, uma ferramenta MCP ativa do agente ou uma ferramenta de CRM); o nome que o modelo inventou MUST NOT ser gravado, pois pode conter texto do cliente final.

#### Scenario: Ferramenta executada com sucesso
- **WHEN** o agente chama uma intenção do Bitrix24 e ela termina bem
- **THEN** existe um registro do agente com origem Bitrix24, resultado de sucesso, a duração e a chave da mensagem

#### Scenario: Ferramenta MCP executada
- **WHEN** o agente chama uma ferramenta MCP e ela termina bem
- **THEN** existe um registro com origem MCP, o nome da ferramenta, resultado de sucesso e a duração, sem a URL da conexão

#### Scenario: Ferramenta com falha
- **WHEN** a ferramenta falha ou estoura o tempo
- **THEN** o registro existe com o resultado correspondente, e o modelo segue recebendo o texto de indisponibilidade de sempre

#### Scenario: Ferramenta inexistente
- **WHEN** o modelo chama um nome que não é de nenhuma ferramenta oferecida ao agente
- **THEN** o registro tem origem desconhecida e resultado de ferramenta não encontrada, sem o nome que o modelo escreveu

#### Scenario: Conversa de teste
- **WHEN** a chamada acontece no teste do agente
- **THEN** o registro traz a origem de teste, separada da conversa real

### Requirement: Nenhum conteúdo do cliente no registro
O registro MUST NOT conter os argumentos da chamada, o retorno da ferramenta, o texto da conversa, o nome ou telefone do contato, nem o endereço da API do cliente. Nenhum campo livre vindo do cliente final MUST ser gravado.

#### Scenario: Chamada com dados do cliente final
- **WHEN** o agente chama uma ferramenta com o nome e o telefone do cliente final como argumentos
- **THEN** o registro não contém esses dados nem o retorno da ferramenta

### Requirement: Gravar não afeta a resposta
A gravação do registro MUST NOT atrasar a resposta ao cliente nem fazê-la falhar. Se não puder ser gravado, o sistema MUST seguir com a resposta, registrar o problema em log técnico e não repetir a gravação em laço.

#### Scenario: Banco indisponível para o registro
- **WHEN** a gravação do registro falha durante uma resposta
- **THEN** a resposta ao cliente é entregue normalmente e o erro fica no log técnico

### Requirement: Retenção dos registros
O sistema MUST apagar, por rotina do worker, os registros mais antigos que o prazo de retenção configurado. A rotina MUST apagar em lotes e MUST NOT alterar registros dentro do prazo.

#### Scenario: Registro vencido
- **WHEN** a rotina roda e existem registros com idade acima do prazo
- **THEN** esses registros são apagados e os mais novos permanecem

#### Scenario: Prazo ausente
- **WHEN** o prazo de retenção não está configurado
- **THEN** vale o padrão do sistema, e a rotina nunca apaga tudo por falta de valor
