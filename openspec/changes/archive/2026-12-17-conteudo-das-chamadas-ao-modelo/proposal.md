## Why

A seção "Chamadas ao modelo" (change `rastro-das-rodadas-e-falhas`) mostra por rodada só números: etapa, `finishReason`, tokens e duração. Quando uma rodada devolve vazio, ou o modelo ignora uma ferramenta, o número não diz o porquê: é preciso ver o que foi enviado ao provedor (histórico, resultados de ferramentas, o empurrão da nova tentativa) e o que ele devolveu. Hoje isso exige ler os logs por SSH e decifrar o banco à mão. Quem analisa conversas quer clicar na linha da rodada e ver a request e a response inteiras.

## What Changes

- **Conteúdo de cada chamada:** a cada chamada ao provedor, o motor interno grava a request inteira (modelo, mensagens, ferramentas oferecidas, `max_tokens`, esforço de raciocínio) e a response inteira (texto, chamadas de ferramenta pedidas com argumentos, `finishReason`, tokens), ou o código do erro quando a chamada falhou. O prompt de sistema vai junto, para a request ficar completa e legível.
- **Retenção curta própria:** o conteúdo expira em 7 dias (`ENGINE_CALL_PAYLOAD_RETENTION_DAYS`, padrão 7), bem antes dos 90 dias do histórico. Os metadados das rodadas e das falhas continuam com a retenção atual; passado o prazo, a linha segue na tabela e o modal diz "conteúdo expirado".
- **Gravação desligável:** `ENGINE_CALL_PAYLOAD_ENABLED` (padrão `false`). Só o staging liga; sem a variável, nada é gravado e nada muda em produção.
- **Modal no backoffice:** clicar numa linha de "Chamadas ao modelo" (no rastro da resposta e no detalhe da falha) abre um modal com as abas Request e Response, em JSON legível com botão de copiar. Cada leitura grava a auditoria `agent.chats.view` antes de responder. O portal nunca recebe esse conteúdo.
- Armazenamento compacto: gzip antes de cifrar, `FieldCipher` por cima, teto por chamada com marca de truncamento, e imagens substituídas por um marcador (nunca o base64).

## Capabilities

### New Capabilities
- `engine-call-payload`: gravação, expiração e leitura (só backoffice, auditada) da request e da response de cada chamada ao modelo.

### Modified Capabilities
<!-- `engine-call-trace` ainda está como change em andamento no repositório; as rodadas apenas ganham um identificador para ligar ao conteúdo, sem mudar seus requisitos. -->

## Impact

- Banco: tabela nova `engine_call_payload` (migration), uma linha por chamada, ligada à resposta (`assistant_message_id`) ou à falha (`message_id`).
- Backend: `engine` (captura da request antes de cada chamada e da response depois, em `converse`; repositório; job de retenção), `chats` (rota de leitura do conteúdo no backoffice com auditoria), `config/env.ts` (duas variáveis).
- Contratos: `TraceRoundView` ganha `callId`; tipo `CallPayloadView` para o modal.
- Frontend (backoffice): linha clicável, modal Request/Response, i18n pt-BR/en/es.
- Privacidade: o conteúdo guarda texto de conversa e de ferramentas (dados de clientes). Por isso cifra, retenção de 7 dias, flag desligada por padrão e auditoria na leitura.
