# Tasks

## 1. Confirmação antes do código

- [ ] 1.1 Testar no OpenRouter um áudio ogg/opus real do WhatsApp e um PDF com texto e um escaneado; anotar formatos e respostas no design
- [x] 1.2 Conferir no staging o evento do Bitrix com áudio e com documento (campos do anexo)

## 2. Canal

- [x] 2.1 Juntar os anexos de todas as mensagens do lote e resolver todos, com testes
- [x] 2.2 Trocar `attachment` por `attachments` no motor, mantendo o GPTMaker igual, com testes

## 3. Mídia no motor interno

- [x] 3.1 Cliente de transcrição no `models/openrouter`, com erros transitórios e definitivos
- [x] 3.2 Extração de TXT, CSV, DOCX e XLSX com limites, com testes
- [x] 3.3 Leitura de PDF pelo OpenRouter, com OCR de reserva
- [x] 3.4 Etapa de mídia no `InternalEngine` (download protegido, limites, cache, blocos de texto, anexo ilegível)
- [x] 3.5 Variáveis de ambiente e `.env.example`

## 4. Custo e tela

- [x] 4.1 Colunas de custo de mídia em `engine_usage`, migration e gravação
- [x] 4.2 Atualizar o aviso do motor interno no frontend (pt-BR, en, es) e seu teste

## 5. Verificação

- [x] 5.1 Rodar a verificação do CI e os testes de integração
- [ ] 5.2 No staging: três áudios seguidos, um PDF, um DOCX e um vídeo pelo WhatsApp
