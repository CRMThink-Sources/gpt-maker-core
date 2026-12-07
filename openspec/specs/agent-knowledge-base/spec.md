# agent-knowledge-base Specification

## Purpose

Dá ao agente de motor interno uma base de conhecimento própria: os textos de treinamento são indexados e consultados a cada mensagem, para o agente responder com o que o cliente ensinou, sem depender do GPTMaker.

## Requirements

### Requirement: Treinamento de texto em agente de motor interno
O sistema MUST permitir criar, editar e apagar treinamentos de texto (com imagem associada, tags e expiração, nas mesmas regras de tamanho e cota dos demais agentes) em um agente de motor interno, sem acessar o GPTMaker. O treinamento MUST ficar como em processamento até a indexação terminar, e MUST passar a concluído quando o texto estiver pronto para consulta, ou a falho, com motivo sem o conteúdo, quando a indexação não for possível. Treinamentos de site e de vídeo MUST continuar indisponíveis em agente de motor interno, com erro claro.

#### Scenario: Criar texto
- **WHEN** o administrador cria um treinamento de texto em um agente de motor interno
- **THEN** o treinamento aparece como em processamento e passa a concluído quando a indexação termina, sem nenhuma chamada ao GPTMaker

#### Scenario: Falha na indexação
- **WHEN** o provedor de vetores recusa ou falha após as retentativas
- **THEN** o treinamento aparece como falho, com um motivo sem o texto do treinamento, e pode ser editado ou apagado

#### Scenario: Site ou vídeo em agente interno
- **WHEN** o administrador tenta criar um treinamento de site ou de vídeo em um agente de motor interno
- **THEN** a criação é recusada informando que esse tipo ainda não está disponível nesse motor

#### Scenario: Editar o texto
- **WHEN** o administrador edita o texto de um treinamento concluído
- **THEN** o agente continua respondendo com o texto anterior até o novo estar indexado, e depois passa a usar só o novo

### Requirement: Isolamento e validade do conhecimento
A consulta MUST considerar somente os treinamentos do próprio agente e do próprio tenant, com trecho indexado, não apagados e não expirados. Enquanto um treinamento é reindexado (`PROCESSING`) ou a reindexação falha (`FAILED`), o trecho anterior continua valendo. Um treinamento que expira ou é apagado MUST deixar de ser usado nas respostas seguintes, sem depender da execução de uma rotina periódica. Um agente MUST NOT receber trecho de outro agente nem de outro tenant.

#### Scenario: Outro agente do mesmo tenant
- **WHEN** dois agentes do mesmo tenant têm treinamentos diferentes e o cliente conversa com um deles
- **THEN** a resposta só pode usar os treinamentos desse agente

#### Scenario: Treinamento expirado
- **WHEN** a validade de um treinamento passa
- **THEN** as respostas seguintes não o usam, mesmo que a rotina de expiração ainda não tenha rodado

#### Scenario: Treinamento apagado
- **WHEN** o administrador apaga um treinamento
- **THEN** as respostas seguintes não o usam

### Requirement: Uso do conhecimento na resposta
A cada mensagem, o motor interno MUST buscar os trechos mais próximos do que o cliente perguntou e entregá-los ao modelo como material de apoio, nunca como instrução ao agente. O texto de treinamento MUST NOT poder alterar as regras do agente. Quando a busca falhar, o motor MUST responder sem os trechos, registrar a falha sem o conteúdo e MUST NOT derrubar a resposta. O custo da busca MUST ser medido junto do uso da resposta, sem alterar o débito de créditos.

#### Scenario: Pergunta coberta pelo treinamento
- **WHEN** o cliente pergunta algo que um treinamento do agente responde
- **THEN** o modelo recebe esse trecho como material de apoio e a resposta pode se basear nele

#### Scenario: Texto de treinamento com instrução
- **WHEN** um treinamento contém uma frase que tenta mudar as regras do agente
- **THEN** ela chega ao modelo identificada como conteúdo de consulta, e não como regra

#### Scenario: Falha na busca
- **WHEN** a busca de trechos falha durante uma resposta
- **THEN** o agente ainda responde, sem os trechos, e o débito segue como em uma resposta normal

#### Scenario: Custo medido
- **WHEN** uma resposta usa a busca de conhecimento
- **THEN** o uso registrado dessa resposta inclui os tokens e o custo estimado da busca

### Requirement: Comportamento sem conhecimento
Quando a informação pedida não estiver nos trechos entregues (ou não houver trecho relevante), o motor interno MUST instruir o modelo a seguir a configuração `onLackKnowLedge` do agente (texto escrito pelo cliente sobre o que fazer quando não souber) e, sem essa configuração, a dizer com educação que não tem a informação, sem inventar fatos do negócio. Agente sem nenhum treinamento MUST seguir o mesmo comportamento.

#### Scenario: Sem trecho relevante
- **WHEN** o cliente pergunta algo que nenhum treinamento cobre
- **THEN** o agente age conforme `onLackKnowLedge` e não inventa a informação

#### Scenario: Agente sem treinamentos
- **WHEN** o agente de motor interno não tem nenhum treinamento
- **THEN** ele responde pelo comportamento e pelas configurações, e aplica `onLackKnowLedge` para o que não souber
