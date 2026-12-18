# Spec Delta

## Purpose

Entrega à equipe do portal um resumo da conversa quando o agente de motor interno passa o atendimento para uma pessoa, para o cliente não precisar repetir o que já disse.

## ADDED Requirements

### Requirement: Nota na transferência
O sistema SHALL publicar uma nota para a equipe ao transferir para atendimento humano uma conversa de agente de motor interno, qualquer que seja o motivo: intenção, limite de respostas, inatividade, fora do horário, mensagem enviada pelo CRM, falta de créditos ou falha na resposta. O sistema SHALL NOT publicar a nota para agente do GPTMaker nem em conversa de teste.

#### Scenario: Transferência pedida por intenção
- **WHEN** um agente de motor interno transfere a conversa por uma intenção
- **THEN** a equipe recebe uma nota sobre essa conversa na transferência

#### Scenario: Agente do GPTMaker
- **WHEN** um agente do GPTMaker transfere a conversa
- **THEN** nenhuma nota é publicada

#### Scenario: Retentativa
- **WHEN** a mesma transferência é reprocessada por falha transitória
- **THEN** a equipe recebe no máximo uma nota

#### Scenario: Nova transferência no mesmo diálogo
- **WHEN** o atendimento volta ao agente e a conversa é transferida de novo
- **THEN** uma nova nota é publicada

### Requirement: Conteúdo da nota
A nota SHALL trazer o contato, o que ele quer, o que já foi feito, o que está pendente e o motivo da transferência, no idioma do portal. Ela SHALL considerar só a sessão atual da conversa, incluindo a mensagem que provocou a transferência, e SHALL NOT afirmar o que não está na conversa nem nos resultados das ferramentas. Mensagem enviada pelo CRM não é tratada como fala do contato.

#### Scenario: Primeira mensagem fora do horário
- **WHEN** a primeira mensagem da sessão chega fora do horário e a conversa é transferida
- **THEN** a nota traz o que o contato escreveu nessa mensagem

#### Scenario: Conversa anterior no mesmo diálogo
- **WHEN** o diálogo foi reaberto e há mensagens de uma sessão anterior
- **THEN** a nota não usa as mensagens da sessão anterior

### Requirement: Visível só para a equipe
A nota SHALL ser publicada em local que o contato externo não acessa. Sem um local seguro disponível para a conversa, o sistema SHALL NOT publicar a nota.

#### Scenario: Contato externo
- **WHEN** a nota é publicada
- **THEN** o contato não a recebe no canal por onde conversa

#### Scenario: Sem local seguro
- **WHEN** não há onde publicar a nota sem expô-la ao contato
- **THEN** a transferência é feita, nada é publicado e a ocorrência é registrada em log sem o texto

### Requirement: A nota não interfere no atendimento
A nota SHALL ser publicada antes de a conversa passar ao operador. A espera pelo modelo SHALL ter um tempo limite, e nenhuma falha ao gerar ou publicar a nota SHALL impedir, desfazer ou repetir a transferência.

#### Scenario: Modelo indisponível
- **WHEN** o modelo falha ao gerar o resumo
- **THEN** a nota é publicada com o contato, as últimas mensagens dele, as ferramentas executadas e o motivo

#### Scenario: Publicação recusada
- **WHEN** o Bitrix24 recusa a nota
- **THEN** a conversa continua transferida

### Requirement: Custo e privacidade
A nota SHALL NOT debitar créditos do portal. O custo da chamada ao modelo SHALL ser registrado no uso do motor sem contar como resposta ao cliente. Sem créditos, o sistema SHALL NOT chamar o modelo. O texto da conversa e da nota SHALL NOT aparecer em logs.

#### Scenario: Portal sem créditos
- **WHEN** a transferência acontece por falta de créditos
- **THEN** a nota é montada sem IA e nenhum crédito é debitado
