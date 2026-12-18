# Design

## Context

`InternalEngine.reply` descarta mensagem sem texto nem imagem. `ConversationService` resolve só o
primeiro `FILE_ID`, e `mergeInboundMessages` guarda só os `params` da primeira mensagem com anexo.
O GPTMaker recebe o link e faz tudo sozinho.

## Goals / Non-Goals

**Goals:** ver as specs. **Non-Goals:** vídeo, `.doc`/`.xls` antigos, responder em áudio, anexo no
chat de teste, treinamento por arquivo, mudança de débito.

## Decisions

**D1. Texto antes do modelo** (escolhida), e não o arquivo direto no modelo: funciona com qualquer
modelo e sobra texto para histórico, busca e rastro.

**D2. Anexos como lista.** `mergeInboundMessages` junta os ids de todas as mensagens;
`EngineInput.attachments` substitui `attachment`. O GPTMaker continua usando o primeiro; a imagem
segue como hoje (a primeira).

**D3. Etapa de mídia no `engine`**, depois de `EngineLimits.admit` (limite estourado não gera custo).
Baixa o link do portal com a `fetch` protegida e teto de bytes; o link nunca vai para log.

**D4. Áudio:** `POST /api/v1/audio/transcriptions` do OpenRouter, áudio em base64, modelo em
`ENGINE_TRANSCRIPTION_MODEL` (inicial `openai/whisper-large-v3`), sem fixar idioma.

**D5. Documento:** TXT/CSV direto; DOCX e XLSX lidos com `fflate` (já é dependência), com teto de
bytes descompactados contra zip bomb; PDF pelo plugin `file-parser` do OpenRouter, motor
`cloudflare-ai` (grátis) e, sem texto, `mistral-ocr` (US$ 2 por mil páginas). Alternativa descartada:
biblioteca local de PDF, que não faz OCR. O modelo que carrega a chamada vem de
`ENGINE_DOCUMENT_MODEL`.

**D6. Formato no histórico:** blocos `[Áudio transcrito] …`, `[Documento nome.pdf] …` e
`[Arquivo não lido: nome, tipo]`, somados ao texto digitado. Cifrado e com a retenção atual.

**D7. Limites (ambiente):** 5 anexos por resposta, 20 MB por áudio, 10 MB por documento, 20 mil
caracteres de texto por documento.

**D8. Custo:** colunas `media_cost_usd` e `audio_seconds` em `engine_usage`.

**D9. Nova tentativa:** o texto obtido fica no Redis por `messageId` + arquivo (mesmo TTL da resposta
guardada), para não pagar duas vezes.

## Confirmado em 2026-12-16

- Evento do `imbot.v2` no staging: áudio chega como anexo `audio` e PDF como `document`.
- O áudio baixado do chat é MP3. `openai/whisper-large-v3` transcreveu 2,8 s por US$ 0,000021
  (cerca de US$ 0,0005 por minuto). Errou o nome "Bitrix" ("Bittrex"), mesmo com `language` e
  `prompt`.
- PDF com texto, motor `cloudflare-ai`: o texto volta em `message.annotations[].file.content`
  (modelo de carga `openai/gpt-4o-mini`, US$ 0,000014).
- Falta: áudio vindo do WhatsApp (pode ser ogg/opus) e PDF escaneado com `mistral-ocr`.

## Risks / Trade-offs

- O WhatsApp costuma mandar ogg/opus e a documentação não confirma opus → primeira tarefa é testar
  com áudio real; se falhar, escolher outro modelo de transcrição antes de seguir.
- A resposta fica mais lenta com transcrição ou OCR.
