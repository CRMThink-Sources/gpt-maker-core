## MODIFIED Requirements

### Requirement: Iniciar conversa de teste
O sistema MUST permitir a quem gerencia agentes iniciar uma conversa de teste com um agente ativo de um tenant ativo. Cada conversa MUST ter um contexto próprio no motor do agente (GPTMaker ou interno), nunca reutilizado por outra conversa, para que o agente não lembre de testes anteriores. Ao iniciar, o testador MAY escolher um contato, lead ou empresa do CRM do próprio portal como cliente simulado. Cada agente MUST manter no máximo 50 conversas de teste; ao criar a 51ª, a mais antiga é excluída.

#### Scenario: Nova conversa sem cliente
- **WHEN** o administrador clica em "Nova conversa" no teste de um agente ativo
- **THEN** uma conversa vazia é criada e listada como a mais recente, sem cliente simulado

#### Scenario: Nova conversa com cliente simulado
- **WHEN** o administrador inicia a conversa escolhendo o contato "Maria Souza" do CRM
- **THEN** a conversa guarda Maria Souza como cliente simulado e mostra o nome dela no cabeçalho da conversa

#### Scenario: Agente inativo
- **WHEN** o administrador tenta iniciar ou continuar uma conversa de teste de um agente inativo
- **THEN** o sistema recusa e informa que o agente precisa estar ativo para ser testado

#### Scenario: Limite de conversas
- **WHEN** um agente já tem 50 conversas de teste e uma nova é criada
- **THEN** a conversa mais antiga do agente é excluída e a nova é criada

#### Scenario: Agente de motor interno
- **WHEN** o administrador inicia uma conversa de teste com um agente de motor interno
- **THEN** a conversa usa um contexto próprio no motor interno e não chama o GPTMaker

### Requirement: Conversar com o agente
O testador MUST poder enviar mensagens de texto (até 4.000 caracteres) e receber a resposta do agente na mesma conversa, na ordem. Enquanto uma resposta está sendo gerada, a mesma conversa MUST NOT aceitar outra mensagem. Falha ou demora do motor do agente (GPTMaker ou interno) MUST resultar em erro recuperável na conversa, sem resposta registrada e sem débito; a mensagem do testador fica registrada como não respondida e pode ser reenviada.

#### Scenario: Pergunta e resposta
- **WHEN** o testador envia "Quais planos vocês têm?"
- **THEN** a mensagem e a resposta do agente aparecem na conversa e ficam guardadas no histórico

#### Scenario: Envio simultâneo na mesma conversa
- **WHEN** o testador tenta enviar uma segunda mensagem antes de a primeira ser respondida
- **THEN** o sistema recusa a segunda mensagem e informa que a resposta anterior ainda está sendo gerada

#### Scenario: GPTMaker indisponível
- **WHEN** o motor do agente (GPTMaker ou interno) não responde dentro do tempo limite
- **THEN** a conversa mostra que o agente não respondeu, nada é debitado e o testador pode tentar de novo

### Requirement: Créditos no teste
Cada resposta de teste entregue MUST debitar o custo vigente do modelo do agente, uma única vez por mensagem, como uma resposta real. Com saldo zerado ou negativo, o envio MUST ser recusado antes de chamar o motor do agente, com aviso de saldo insuficiente. O modal MUST informar que o teste consome créditos.

#### Scenario: Resposta debitada
- **WHEN** o agente responde uma mensagem de teste usando um modelo de custo 2 créditos
- **THEN** o saldo do tenant diminui 2 créditos e o lançamento identifica a resposta de teste

#### Scenario: Sem saldo
- **WHEN** o tenant está sem créditos e o testador envia uma mensagem
- **THEN** o sistema recusa com aviso de saldo insuficiente, sem chamar o motor do agente e sem debitar
