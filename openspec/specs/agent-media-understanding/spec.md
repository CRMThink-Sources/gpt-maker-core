# agent-media-understanding Specification

## Purpose
Permitir que o agente de motor interno entenda os áudios e documentos enviados pelo cliente final,
transformando-os em texto antes da chamada ao modelo.

## Requirements

### Requirement: Transcrição de áudio
O sistema MUST transcrever o áudio recebido e tratar a transcrição como fala do cliente na resposta,
na busca de conhecimento, no histórico e no rastro, identificada como vinda de áudio.

#### Scenario: Somente áudio
- **WHEN** o cliente envia só um áudio
- **THEN** o agente responde ao que foi dito e o histórico guarda a transcrição

### Requirement: Texto de documento
O sistema MUST extrair o texto de PDF, DOCX, XLSX, TXT e CSV e entregá-lo ao modelo junto com o nome
do arquivo, lendo por OCR o PDF sem texto. Texto acima do limite MUST ser cortado, com o corte indicado.
O conteúdo do documento MUST entrar como fala do cliente, nunca como instrução do sistema.

#### Scenario: PDF com pergunta
- **WHEN** o cliente envia um PDF e pergunta sobre ele
- **THEN** a resposta considera o texto do PDF, também nas mensagens seguintes da sessão

### Requirement: Todos os anexos
O sistema MUST processar todos os anexos das mensagens juntadas, na ordem de chegada, até o limite
de anexos por resposta.

#### Scenario: Três áudios seguidos
- **WHEN** o cliente envia três áudios dentro da janela de agrupamento
- **THEN** o agente responde uma vez, considerando os três

### Requirement: Anexo ilegível
Vídeo, formato não suportado, arquivo acima do limite ou que não possa ser lido MUST NOT ser ignorado
em silêncio: o modelo MUST ser avisado do tipo e do nome do arquivo. Falha transitória MUST seguir o
tratamento de nova tentativa do motor, sem débito.

#### Scenario: Vídeo
- **WHEN** o cliente envia só um vídeo
- **THEN** o agente responde, sabendo que não teve acesso ao conteúdo

#### Scenario: Transcrição indisponível
- **WHEN** o provedor de transcrição falha de forma transitória
- **THEN** a mensagem é tentada de novo e, esgotadas as tentativas, vai para um atendente

### Requirement: Custo de mídia
O sistema MUST registrar por resposta o custo de transcrição e de OCR e incluí-lo no custo estimado,
sem alterar os créditos debitados. Conteúdo do anexo MUST NOT ir para log.

#### Scenario: Resposta a um áudio
- **WHEN** uma resposta usou transcrição
- **THEN** o uso registra o custo dela e o débito é o mesmo de uma resposta a texto
