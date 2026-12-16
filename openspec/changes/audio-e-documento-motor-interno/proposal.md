# Proposal

## Why

No motor interno, o cliente final que manda só um áudio ou um documento não recebe resposta nenhuma:
a mensagem é ignorada. Vários anexos seguidos também se perdem, porque só o primeiro segue ao motor.

## What Changes

- Áudio recebido é **transcrito** e o agente responde como se o cliente tivesse digitado.
- Documento (PDF, Word `.docx`, Excel `.xlsx`, TXT e CSV) tem o **texto extraído** e entra na
  conversa. PDF escaneado é lido por OCR.
- **Todos** os anexos das mensagens juntadas são processados, na ordem, e não só o primeiro.
- O texto obtido entra no histórico, na busca da base de conhecimento e no rastro.
- Anexo que não dá para ler (vídeo, formato não suportado, grande demais, corrompido) deixa de ser
  ignorado: o agente é avisado e responde ao cliente.
- O custo de transcrição e OCR é medido por resposta. O débito de créditos **não muda**.

## Capabilities

### New Capabilities
- `agent-media-understanding`: transformar em texto os áudios e documentos recebidos pelo agente de
  motor interno, com limites, falhas e medição de custo.

### Modified Capabilities
- `internal-engine`: áudio deixa de ser ignorado; o aviso de recursos não cobertos é atualizado.

## Impact

- `backend/src/modules/channel` (resolução de todos os anexos), `engine` (etapa de mídia),
  `models/openrouter` (cliente de transcrição e leitura de PDF).
- Schema: colunas de custo de mídia em `engine_usage` (migration nova).
- Ambiente: modelos de transcrição e de leitura de documento, e limites.
- Frontend: texto do aviso do motor interno.
- Sem dependência nova. O motor do GPTMaker não muda. O chat de teste (sem anexo) não muda.
