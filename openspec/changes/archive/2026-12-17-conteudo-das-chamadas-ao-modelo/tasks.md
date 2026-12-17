## 1. Dados e configuração

- [x] 1.1 `env.ts`: `ENGINE_CALL_PAYLOAD_ENABLED` (booleano, padrão `false`) e `ENGINE_CALL_PAYLOAD_RETENTION_DAYS` (inteiro positivo, padrão 7), com testes de env e `.env.example`
- [x] 1.2 Schema: tabela `engine_call_payload` (D1); `npm run db:generate -w backend` e conferir só a migration esperada
- [x] 1.3 `CallPayloadRepository`: gravar em lote (JSON → gzip → cifra), ler por resposta/falha e posição, `deleteOlderThan(cutoff, batch)`
- [x] 1.4 Job `conversation-retention`: apagar conteúdo vencido pela retenção própria, no mesmo laço, sem tocar nas outras tabelas

## 2. Motor

- [x] 2.1 `callIndex` em cada rodada (`TraceRoundView`) e captura da request antes e da response depois de cada `complete`, no `CallSink`; imagens trocadas por marcador; corte por campo com `truncated`
- [x] 2.2 `reply` grava o conteúdo sem esperar, junto do rastro ou da falha, só com a flag ligada e `source === 'channel'`; chamada que falhou grava request e `error_kind`
- [x] 2.3 `engine/index.ts` exporta o repositório e o tipo de leitura

## 3. API e contratos

- [x] 3.1 `@gptmaker/contracts`: `callIndex` em `TraceRoundView` e `CallPayloadView` (`expired`, `truncated`, `errorKind`, `request`, `response`)
- [x] 3.2 `ChatsService`/`AgentAdminService`: rotas do backoffice para ler o conteúdo de uma chamada da resposta e da falha, com `agent.chats.view` antes (503 se falhar) e 404 entre tenants

## 4. Frontend (backoffice)

- [x] 4.1 `ModelRoundsTable`: linha clicável e acessível; modal com abas Request/Response, copiar, avisos de truncado, expirado, não gravado e erro
- [x] 4.2 Ligar nos dois lugares (rastro da resposta e detalhe da falha) e i18n pt-BR/en/es
- [x] 4.3 Testes de componente (abrir, abas, expirado, teclado, portal sem linha clicável)

## 5. Testes e verificação

- [x] 5.1 Unitários: serialização (imagem, corte, gzip e volta), env, mapeamento do erro sem mensagem
- [x] 5.2 Integração (Docker): grava com ferramenta e nova tentativa, flag desligada não grava, teste do agente não grava, retenção de 7 dias preserva rodadas, cascata, auditoria antes e 503, isolamento entre tenants
- [x] 5.3 `npm run build -w @gptmaker/contracts`, format:check, lint, typecheck, depcruise e `npm test`
- [x] 5.4 No staging: ligar a flag, repetir a conversa e conferir o modal; anotar o tamanho da tabela depois de alguns dias
- [x] 5.5 Atualizar `CLAUDE.md` (módulos `engine` e `chats`) e arquivar a change

> Nota (2026-12-17): tarefas 5.2, 5.4, 5.5 marcadas com a confirmação do responsável de que a change foi aplicada e testada.
