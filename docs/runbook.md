# Runbook de operação

Guia para quem opera o ThinkFlow (staging e produção). Cada seção diz o que o sistema faz sozinho, como
conferir e o que fazer na mão. Onde **não existe** ferramenta pronta, isso está escrito: não improvise
sem ler a seção.

Convenções dos comandos (ajuste o diretório e o ambiente):

| Ambiente | Diretório da stack | Domínio da API                          |
| -------- | ------------------ | --------------------------------------- |
| Produção | `/opt/gptthink`    | `api.gptthink.crmthink.com.br`          |
| Staging  | `/opt/gptmaker`    | `api.thinkflow-staging.crmthink.com.br` |

```sh
ssh deploy@159.89.95.146
cd /opt/gptthink            # ou /opt/gptmaker no staging
alias dc='docker compose -f docker-compose.prod.yml --env-file .env'
dc logs -f backend-api backend-worker
```

Logs são JSON (pino). O campo `"alert":true` marca o que merece alerta; `"alert":"security"` marca
assinatura da plataforma recusada. Exemplo: `dc logs --since 1h backend-worker | grep '"alert":true'`.

## 0. Visão rápida

- Saúde: `curl -fsS https://<api>/health/ready` (Postgres, Redis, RabbitMQ). Worker: `:9464/health/live`
  (só na rede interna).
- Métricas: API `:3001/metrics` e worker `:9464/metrics`, ambos só na rede interna (o Caddy devolve 404 em
  `/metrics`). Não há Prometheus/Grafana configurado (tarefas 16.1/16.2). **Não existem métricas** de
  tamanho de DLQ, eventos de pagamento pendentes, outbox ou reconciliação: use o backoffice, o SQL e os logs.
- Backoffice: `https://<domínio do app>/admin` (tela **Erros** = `/admin/operations`).
- Jobs do worker (cron no fuso do processo, normalmente UTC; confira com `dc exec backend-worker date`,
  porque nenhum `TZ` é definido):

| Job                          | Cron           | Função                                              |
| ---------------------------- | -------------- | --------------------------------------------------- |
| `notification-dispatch`      | a cada 30 s    | avisos ao cliente (crédito, pagamento, campanhas)   |
| `automatic-notifications`    | `5 * * * *`    | avisos automáticos (trial e vencimento)             |
| `payments-outbox`            | a cada 1 min   | espelha agentes na assinatura da plataforma         |
| `subscription-events-sweep`  | a cada 1 min   | republica eventos de assinatura pendentes           |
| `installation-events-sweep`  | a cada 1 min   | republica eventos de instalação pendentes           |
| `trigger-retries`            | a cada 1 min   | retentativas de gatilhos                            |
| `function-publication-sweep` | a cada 1 min   | publicação de funções do agente                     |
| `trial-expiry`               | `*/15`         | expira créditos de trial vencidos                   |
| `training-expiry`            | `*/15`         | expira treinamentos com prazo vencido (até 50/vez)  |
| `grace-expiry`               | `*/15`         | encerra carência de pagamento                       |
| `agent-webhooks-reconcile`   | `*/15`         | alinha webhooks do GPTMaker                         |
| `workspace-health`           | `*/15`         | status e créditos do workspace                      |
| `chatbot-reconcile`          | `*/15`         | registro do chatbot no Bitrix                       |
| `reconciliation-retry`       | `40 * * * *`   | retenta dias de consumo pendentes                   |
| `workspace-sync`             | `0 * * * *`    | agentes órfãos / `OUT_OF_SYNC`                      |
| `training-sync`              | `30 * * * *`   | treinamentos                                        |
| `training-image-cleanup`     | `15 4 * * *`   | limpeza de imagens                                  |
| `conversation-retention`     | `17 * * * *`   | apaga histórico do motor interno vencido (lotes)    |
| `agent-inactivity`           | a cada 1 min   | degraus de inatividade do agente de motor interno   |
| `reconciliation-daily`       | `20 6 * * *`   | reconciliação de consumo (03:20 de Brasília se UTC) |
| `subscription-consistency`   | `17 */6 * * *` | confere assinaturas com a plataforma                |

Cada job usa lock no Redis: mais de um worker não duplica a execução.

## 1. DLQ (mensagens do canal que falharam)

### Como funciona

- Entrada: filas `channel.inbound.0..N-1` (`CHANNEL_INBOUND_PARTITIONS`, padrão 4), uma partição por diálogo.
- Falha transitória (GPTMaker/Bitrix fora): reagenda em 10 s, 1 min e 5 min (`CHANNEL_RETRY_DELAYS_MS`).
  Esgotadas as tentativas, vai para `channel.inbound.dlq`.
- Junção das mensagens seguidas do cliente: o webhook guarda a mensagem numa lista Redis
  (`channel:batch:<portal>:<diálogo>`, TTL 1 h) e agenda um aviso na fila `channel.debounce.<ms>ms`
  (sem consumidor; o TTL é a janela `CHANNEL_DEBOUNCE_MS`, padrão 3 s, e o aviso volta à partição do
  diálogo). O worker entrega **uma** mensagem com os textos juntos; `CHANNEL_DEBOUNCE_MAX_MS` (10 s) é
  o teto. `CHANNEL_DEBOUNCE_MS=0` desliga. Trocar a janela cria uma fila nova; a antiga fica vazia e
  pode ser apagada. Mensagem "presa": confira se a lista existe no Redis e se há aviso na fila de
  espera; sem Redis ou sem fila a mensagem segue direto, sem junção. Logs: `mensagens do cliente
juntadas`, `lote não entregue`.
- Erro permanente (`BitrixError` `API_ERROR`/`UNINSTALLED`/`AUTH_ERROR` ou erro de conversa permanente):
  vai direto para a DLQ.
- Mensagem malformada (sem tenant/agente/diálogo) é descartada e só aparece no log.
- `channel.transfer.dlq` recebe as transferências para humano que falharam.
- As DLQs **não têm consumidor nem TTL**: nada as reprocessa sozinho.
- Ao cair na DLQ o sistema já age: grava `message_log` como `FAILED` (com tentativas e erro) e, se a
  resposta ainda não tinha sido enviada, **transfere o diálogo para um operador humano** sem debitar
  créditos. Por isso, na maioria dos casos, não é preciso reprocessar.
- Alertas nos logs: `mensagem do chatbot esgotou as tentativas (DLQ)`, `... erro permanente (DLQ)` e
  `mensagem na DLQ e diálogo não transferido ao operador` (este é o grave: o cliente ficou sem resposta).

### Conferir

1. Backoffice → **Erros**: tamanho das duas DLQs e ranking de falhas por portal (7 dias).
   `GET /admin/operations/dlq/inbound?limit=20` (ou `transfer`) lista metadados (portal, diálogo,
   tentativas, último erro), sem o texto do cliente. A leitura não consome a mensagem.
2. Detalhe por portal: `GET /admin/tenants/:id/failures` (30 dias).
3. Direto no RabbitMQ (a porta 15672 **não** é publicada em produção):
   `dc exec rabbitmq rabbitmqctl list_queues name messages | grep dlq`.

### Agir

1. Leia o último erro. Se for de dependência (GPTMaker/Bitrix fora), confirme que voltou
   (`/health`, status do workspace em Backoffice → Workspace).
2. Se o log mostrou `diálogo não transferido`, avise o cliente/atendimento do portal: aquele diálogo
   precisa de atendimento humano manual.
3. `AUTH_ERROR`/`UNINSTALLED` na DLQ → veja a seção 2.
4. Esvaziar: `POST /admin/operations/dlq/:queue/purge` (só ADMIN, auditado). **É total**, não existe
   descarte individual. Faça depois de registrar o que importava (ticket com a lista do `peek`).

### Não existe

- Rota, CLI ou job para **reprocessar** uma DLQ. Reprocessar exigiria shovel/Management do RabbitMQ
  (plugin habilitado, nenhum shovel configurado, porta não exposta; só via `docker compose exec` ou
  túnel SSH). Como a resposta ao cliente expira de sentido rápido e já houve transferência humana,
  o padrão é **não reprocessar**.
- Mudar `CHANNEL_INBOUND_PARTITIONS` só com as filas vazias; mudar `CHANNEL_RETRY_DELAYS_MS` cria filas
  novas e deixa as antigas órfãs.

## 2. Reautorização de tenant (`AUTH_ERROR`)

### Como funciona

- O backend **não renova token do Bitrix**: o refresh token fica no `crmthink-platform`. Aqui só há cache
  Redis cifrado até `expiresAt - 5 min`. Plataforma respondendo 409 vira `AUTH_ERROR`; 410 vira
  `UNINSTALLED`.
- O status do portal muda para `AUTH_ERROR` quando a plataforma envia o evento `installation.auth_error`
  (processado pelo worker). Log: `portal com erro de autorização; processamento pausado`.
- Efeito: novas mensagens viram `SKIPPED_INACTIVE` e não chegam ao GPTMaker; sync do chatbot é pulado;
  ações de gatilho falham como transitórias. Os agentes **não** são inativados.
- O cliente vê um banner no app pedindo que um administrador reinstale o app. **Não há notificação
  Bitrix** nem alerta para o operador além do log.

### Voltar ao normal

1. Confirme o status em Backoffice → Portais (`/admin/tenants`).
2. Peça ao administrador do portal para **reinstalar o app** (ou reautorizar). A reinstalação passa pelo
   instalador (`/platform/installer`), força `status=ACTIVE` (exceto se estava `SUSPENDED`), limpa os
   caches de token e confere com `app.info`.
3. Alternativa: a plataforma enviar `installation.auth_restored` (volta a `ACTIVE` sozinho).
4. Valide: nova mensagem no canal responde; `message_log` deixa de registrar `SKIPPED_INACTIVE`.

### Atenção

- `POST /admin/tenants/:id/reactivate` **só funciona para `SUSPENDED`** (senão 409
  `TENANT_STATUS_CONFLICT`). Não existe rota/CLI admin para tirar do `AUTH_ERROR`.
- Se o erro voltar logo após reativar, o problema é a autorização na plataforma/Bitrix: investigue lá.
- Suspensão manual (`POST /admin/tenants/:id/suspend`) aceita `ACTIVE` ou `AUTH_ERROR`.

## 3. Rotação de segredos

Todo segredo vive no secret `ENV_FILE` do GitHub Environment (`staging`/`production`). Fluxo geral:
editar o `ENV_FILE` → Actions → **Deploy** (mesmo SHA; produção pede aprovação) → conferir
`/health/ready`. O deploy volta sozinho para a tag anterior se o health falhar, mas isso **não** desfaz
alterações feitas fora do deploy (senha do banco, por exemplo).

| Segredo                                                    | Rotaciona?           | Procedimento / impacto                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PLATFORM_WEBHOOK_SECRETS`                                 | Sim, sem corte       | 1) gere o novo no `crmthink-platform`; 2) `novo,antigo` no `ENV_FILE` e deploy; 3) plataforma passa a assinar com o novo; 4) depois de ~24 h, só `novo` e deploy. Assinatura inválida aparece como `alert:"security"`.                                                                                                                          |
| `PLATFORM_API_KEY`                                         | Sim, com coordenação | Rotação é feita na plataforma (fora deste repo); valor único: troque no `ENV_FILE` e faça deploy no mesmo momento. Chamadas à plataforma falham entre a troca de um lado e do outro.                                                                                                                                                            |
| `GPTMAKER_API_TOKEN`                                       | Sim                  | Novo token em app.gptmaker.ai (developers), `ENV_FILE`, deploy. **Não** troque `GPTMAKER_WORKSPACE_ID`: o `workspace-sync` trataria os agentes como órfãos.                                                                                                                                                                                     |
| `STORAGE_ACCESS_KEY/SECRET_KEY`                            | Sim                  | Crie chave nova no painel DigitalOcean (API → Spaces Keys, só desse ambiente), `ENV_FILE`, deploy, revogue a antiga. Bucket é compartilhado; o prefixo (`staging`/`production`) e a chave são por ambiente.                                                                                                                                     |
| Senhas Postgres e RabbitMQ                                 | Manual               | Mudar o `.env` **não** altera banco/broker já inicializados. Faça `ALTER USER ... PASSWORD` no Postgres e `rabbitmqctl change_password` no RabbitMQ e **na mesma janela** atualize `POSTGRES_PASSWORD`/`DATABASE_URL` e `RABBITMQ_*`/`RABBITMQ_URL` (precisam coincidir) e faça deploy. Janela de indisponibilidade esperada. Não automatizado. |
| `DEPLOY_SSH_KEY`, `GHCR_PULL_TOKEN`                        | Sim                  | Troque o secret e a chave autorizada do usuário `deploy`; teste com um deploy do mesmo SHA.                                                                                                                                                                                                                                                     |
| Stripe                                                     | n/a aqui             | As chaves secretas ficam no `crmthink-platform`; este repo só recebe `PUBLIC_STRIPE_PUBLISHABLE_KEY` no frontend.                                                                                                                                                                                                                               |
| Tokens de webhook de agente                                | Automático           | O job `agent-webhooks-reconcile` troca o token quando `API_PUBLIC_URL` muda ou o hash diverge. Não há rotação manual.                                                                                                                                                                                                                           |
| Token de CRM do agente (MCP)                               | Por agente           | Reabilitar o acesso do agente ao CRM gera token novo; o cliente atualiza onde o usou.                                                                                                                                                                                                                                                           |
| Segredo HMAC de webhook de saída (`trigger_action.secret`) | Por ação             | Exibido uma vez; recriar a ação gera novo e o receptor precisa ser atualizado.                                                                                                                                                                                                                                                                  |
| **`DATA_ENCRYPTION_KEY`**                                  | **NÃO**              | Ver abaixo.                                                                                                                                                                                                                                                                                                                                     |

### `DATA_ENCRYPTION_KEY` — não rotacionar

O `FieldCipher` aceita **uma** chave e só o formato `v1:`. Não há suporte a múltiplas chaves nem CLI de
re-cifragem. Trocar a chave torna ilegíveis: `tenant_ai_key.api_key`, `agent_crm_access.token_encrypted`,
`trigger_action.secret`, `backoffice_user.totp_secret` (operadores teriam de refazer o TOTP via
`POST /admin/operators/:id/reset-totp`) e os caches Redis cifrados. Guarde a chave atual em cofre com
backup: perdê-la equivale a perder esses dados. Se um dia for necessário rotacionar (vazamento), isso
vira uma migração própria (ler com a chave antiga, regravar com a nova, versão `v2:`), com change de
OpenSpec: **não está implementado**.

### Antes de qualquer rotação

Confirme que `infra/.env.staging`, `infra/.env.production` e `infra/.env.staging.github` (se existirem
na sua máquina) estão no `.gitignore` e nunca vão para o repositório.

## 4. Backup e restore

### Situação hoje

- **Não há backup automatizado no repositório** (sem cron, sem script). A recomendação é ligar os
  **backups do Droplet e do Volume** no painel DigitalOcean (ver `docs/producao.md` §2). Confirme que
  estão ativos antes de tratar a produção como protegida.
- Dados: Postgres em `${DATA_DIR}/postgres`, RabbitMQ em `${DATA_DIR}/rabbitmq`, Redis (AOF) em
  `${DATA_DIR}/redis`, com `DATA_DIR=/mnt/gptmaker-data/{staging,production}` (Volume `gptmaker-data`).

### Backup manual (antes de mudança arriscada)

```sh
dc exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > /root/pre-mudanca-$(date +%F).dump
ls -lh /root/pre-mudanca-*.dump   # confirme que não está vazio; copie para fora do Droplet
```

### Restore do Postgres

1. Avise o time e **pare quem escreve**: `dc stop backend-api backend-worker`.
2. Restaure em banco **vazio**. O `credit_ledger` é append-only (trigger bloqueia
   UPDATE/DELETE/TRUNCATE), então não restaure por cima de dados existentes nem use `pg_restore --clean`
   só de dados: crie um banco novo (ou apague e recrie o banco) e restaure inteiro.

```sh
dc exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
dc exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner' < /root/pre-mudanca-AAAA-MM-DD.dump
```

3. Suba de volta: `dc start backend-api backend-worker`. A API aplica as migrations pendentes no boot
   (`RUN_MIGRATIONS=true`, só o papel `api`). Um dump completo já traz as aplicadas.
4. Valide: `/health/ready`, login no backoffice, um portal conhecido (saldo = soma do ledger),
   `message_log` recente.
5. Correção de saldo depois do restore: **só lançamento compensatório** (`ADJUSTMENT`/`REFUND`), nunca
   edição de linha.

### Redis e RabbitMQ

- Redis: perder só perde locks, caches de token e as pendências da reconciliação; a reconciliação diária
  reprocessa `RECONCILIATION_LOOKBACK_DAYS` (3) dias de novo.
- RabbitMQ: eventos de pagamento/instalação e publicação de funções estão no Postgres e as varreduras
  republicam. Mensagens do chatbot em trânsito se perdem junto com o volume.
- Se perder o `DATA_ENCRYPTION_KEY`, o restore do Postgres não basta (seção 3).

### Rollback de versão

Actions → **Deploy** → Run workflow, com `environment` e `image_tag` (SHA anterior). O `deploy.sh`
espera o health por até 2 min e volta sozinho se falhar. **Rollback de imagem não desfaz migrations**
(não há migration "down"): se a migration nova for incompatível com o código antigo, restaure o banco ou
crie migration corretiva.

## 5. Fechamento mensal

Não há "fechamento" manual: ciclo e reconciliação são automáticos. O que se faz no mês é **conferir**.

### Ciclos de crédito (sem job de virada)

- A virada é guiada por eventos da plataforma (`subscription.activated`/`renewed`): expira o saldo de
  `PLAN` e `EXTRA` (`EXPIRE`), concede `plan_entitlement.credits_per_cycle` (`GRANT`) e abate estornos
  pendentes. É idempotente por assinatura + início do período.
- Plano **sem `plan_entitlement`** gera `alert:true` "plano sem direitos cadastrados; ciclo sem créditos".
  Corrija em Backoffice → Planos (`PUT /admin/plans/:planId`); vale para a próxima virada (para o ciclo
  já aberto, use concessão manual com justificativa: `POST /admin/tenants/:id/credits`).
- Carência: 24 h após a falha de pagamento (fim de semana empurra para segunda, fuso de São Paulo);
  `grace-expiry` inativa os agentes ao vencer.
- Trial: 500 créditos na carteira `TRIAL`; `trial-expiry` expira os vencidos.

### Reconciliação de consumo

- `reconciliation-daily` (06:20 no fuso do processo) lê o consumo real por agente/modelo no GPTMaker dos
  últimos 3 dias (exceto hoje) e lança `ADJUSTMENT` para igualar ao que foi debitado. Diferença acima do
  limite fica em `REVIEW` e **não é lançada** (`alert:true` "ajuste aguardando revisão").
- `reconciliation-retry` (minuto 40 de cada hora) retenta dias que falharam; abandona após 14 dias
  (`warn`: "reconciliação do agente abandonada após 14 dias").

### Checklist (primeiros dias do mês seguinte)

1. Backoffice → Consumo (`GET /admin/reconciliation/partner-report?month=AAAA-MM`): **dias encerrados =
   dias do mês** (o mês corrente só vale até ontem). Dia faltando = coleta pendente.
2. `GET /admin/reconciliation/reviews`: nenhum item `open`. Para cada um, decida (ADMIN):
   `POST /admin/reconciliation/reviews/:agentId/:AAAA-MM-DD` com `approve` (lança `debitado - real`)
   ou `dismiss` (mantém). A decisão vale enquanto os totais do dia não mudarem. Auditado.
3. Logs do período sem `reconciliação do agente falhou; pendente`/`abandonada`:
   `dc logs --since 72h backend-worker | grep -E 'falhou; pendente|abandonada'`.
4. Pendências no Redis: `dc exec redis redis-cli SMEMBERS reconciliation:pending` (formato
   `<agentId>|<dia>`) e `reconciliation:pending-unlinked`.
5. Consumo órfão (agentes sem portal, `usage_daily_unlinked`): resolva em Backoffice → Workspace
   (remover ou vincular) antes de fechar a conta com a fatura do partner.
6. Custo e margem: o relatório usa `GPTMAKER_CREDIT_COST_CENTS` (sem ele mostra só créditos). A conta
   partner é pós-paga: compare o consumo com a **fatura** do GPTMaker (não existe endpoint de consumo do
   workspace inteiro). Saldo 0 no workspace é normal.
7. Receita: vem dos eventos de pagamento **processados**; assinaturas são estimadas pelo preço do plano.
   Eventos presos (seção 6) distorcem o número: resolva-os antes.

### Não existe

- Disparo manual da reconciliação (sem rota nem CLI). Um dia só é refeito pelos crons, dentro da janela
  de 3 dias ou pela pendência. Dia mais antigo que a janela e sem pendência exige intervenção de
  desenvolvimento.

## 6. Eventos de pagamento pendentes

### Entrada (plataforma → ThinkFlow)

- `POST /platform/events` (assinado, HMAC com janela de 5 min) grava em `payment_event` (dedupe por
  `event_id`) e publica no RabbitMQ. Se o publish falhar, fica para a varredura.
- Status: `RECEIVED`, `PROCESSED`, `OBSOLETE`, `FAILED`. As varreduras (`subscription-events-sweep`,
  `installation-events-sweep`, 1 min) republicam `RECEIVED`/`FAILED` com `attempts < 20` e mais de 60 s,
  até 100 por rodada. Com **20 tentativas** o evento fica `FAILED` para sempre (log `alert:true`).
- Compras (`purchase.paid`) com créditos de pacote ausentes falham e pedem ação manual.

```sql
-- eventos que não fecharam
SELECT event_id, type, tenant_id, status, attempts, left(error, 120) AS erro, received_at
FROM payment_event
WHERE status IN ('RECEIVED','FAILED')
ORDER BY received_at;
```

(`dc exec postgres sh -c 'psql -U "$POSTGRES_USER" "$POSTGRES_DB"'`; o portal também mostra os últimos 30
eventos com status/erro em Backoffice → Portais → Assinatura.)

### Agir

1. `RECEIVED`/`FAILED` com `attempts < 20`: aguarde 1–2 min; a varredura resolve. Se persistir, leia o
   `error`: dado inválido no evento, plano sem direitos (seção 5) ou plataforma fora.
2. Divergência de projeção (o evento nunca chegou): Backoffice → portal → Assinatura →
   **Conferir com a plataforma** (`POST /admin/tenants/:id/subscription/check`, ADMIN). Gera o evento que
   faltou, idempotente. O mesmo roda a cada 6 h (`subscription-consistency`) para todos os portais.
   **Compras perdidas (`purchase.paid`) não são reconstruídas**: lance crédito manual com justificativa
   (`POST /admin/tenants/:id/credits`) depois de confirmar o pagamento na plataforma/Stripe.
3. `FAILED` com 20 tentativas: não há reprocesso pronto. Corrija a causa e, **com aprovação de quem for
   responsável pelo banco**, devolva à fila (manual, não suportado oficialmente; confira o evento antes):

```sql
UPDATE payment_event SET status = 'RECEIVED', attempts = 0 WHERE event_id = '<id>';
```

A varredura o pega no minuto seguinte. Idempotência do ledger evita lançamento duplicado.

### Saída (ThinkFlow → plataforma): `payments_outbox`

- Hoje só `agent-item.sync` (espelha o agente como item não cobrável da assinatura). Job `payments-outbox`
  (1 min), backoff `min(60 s·2^(n-1), 1 h)`, **20 tentativas** e então `FAILED` (`alert:true` "chamada ao
  crmthink-platform falhou"). `DONE` com `last_error` = "skipped" (sem assinatura/agente inexistente), ok.

```sql
SELECT id, tenant_id, aggregate_ref, status, attempts, next_attempt_at, left(last_error, 120) AS erro
FROM payments_outbox
WHERE status = 'FAILED' OR (status = 'PENDING' AND next_attempt_at < now() - interval '15 minutes');
```

- Não existe rota/CLI para reenfileirar `FAILED`. Depois de corrigir a causa (plataforma fora, assinatura
  inexistente): `UPDATE payments_outbox SET status='PENDING', attempts=0, next_attempt_at=now() WHERE id=<id>;`
  (manual, mesmas ressalvas). Impacto de não sincronizar é só o espelho na plataforma, não cobrança.

### Avisos ao cliente

`notification_log` (`PENDING`/`SENT`/`FAILED`, 10 tentativas, job a cada 30 s): crédito 80%/zerado,
pagamento falhou, período acabando, modelo rebaixado. Falhas aparecem em Backoffice → Erros.

## 7. Operação geral

- **Operador do backoffice**: `dc exec backend-api node dist/cli/create-operator.js --email <e> --name "<n>"`
  (`--role SUPPORT` opcional; imprime senha temporária uma vez, TOTP no primeiro login). Perda de TOTP/senha:
  `POST /admin/operators/:id/reset-totp` e `/reset-password` (ADMIN).
- **Agentes legados**: `dist/cli/strip-agent-prefix.js [--apply]` e `dist/cli/discard-legacy-agents.js [--apply]`
  (sem `--apply` só lista). Use o caminho `dist/cli/` na imagem (os scripts do `package.json` usam
  `dist/src/cli/` e servem para execução local).
- **Workspace GPTMaker**: Backoffice → Workspace (checar agora, sincronizar, remover/vincular órfão,
  `OUT_OF_SYNC`).
- **Deploy**: push em `develop` → staging; `master` → produção com aprovação do Environment. Rollback:
  seção 4.
- **Capacidade**: duas stacks no mesmo Droplet; `free -m` com swap constante → aumentar o Droplet.
- **Logs dos contêineres**: json-file, 20 MB × 5 arquivos; disco do Droplet sem alerta automático ainda
  (tarefa 16.2).

## 8. Lacunas conhecidas (para evoluir)

1. Sem reprocesso de DLQ, de `payment_event`/`payments_outbox` esgotados nem disparo manual da reconciliação.
2. Sem rotação da `DATA_ENCRYPTION_KEY` e sem rotação automatizada das senhas de Postgres/RabbitMQ.
3. Sem backup automatizado no repositório; depende dos backups do Droplet/Volume no painel.
4. Sem métricas de DLQ, eventos pendentes, outbox e reconciliação, e sem Prometheus/Grafana/alertas (16.1/16.2).
5. `AUTH_ERROR` sai só por reinstalação ou evento da plataforma; não há ação admin.
6. Fuso dos crons depende do `TZ` do contêiner (não definido): confirmar em produção.

## 9. Agenda do agente (Calendário do Bitrix24)

Change `agent-calendar-scheduling`. Ferramentas MCP `horarios_livres`, `agendar_compromisso` e
`agendamentos_do_cliente` (detalhes em `docs/crm-tools.md`). Exige `CRM_TOOLS_ENABLED=true` e o Acesso ao
CRM ligado no agente.

### Reautorização do escopo `calendar`

- O app precisa do escopo **Calendário** (`calendar`) no cadastro do aplicativo na plataforma. Portais que
  já tinham o app instalado **não ganham o escopo sozinhos**: o administrador do portal precisa
  **reinstalar/reautorizar** o app (mesmo caminho da seção 2).
- Sintoma: o card **Agenda** do agente mostra "reautorizar o aplicativo" e o agente diz que o calendário
  não está liberado. Nos logs `ferramenta do CRM` o resultado é `unavailable`.
- Conferir: `app.info` do portal lista `calendar` nos escopos (ver `docs/bitrix-observado.md`, "Escopos da
  instalação").
- Depois de reinstalar, não há nada a reiniciar: a próxima chamada do agente já usa o escopo.

### Publicar uma mudança nas ferramentas

- O GPTMaker só relê as ferramentas quando `TOOLS_VERSION` (`mcp.controller.ts`) muda; quem manda ele reler
  é o **worker, ao subir**. Depois de um deploy que mexa no nome, na descrição ou no esquema de uma
  ferramenta, confirme no log do worker `ferramentas do CRM alinhadas`. Um teste trava a versão ao conteúdo.

### Rollback

- **Desligar para um agente**: no card Agenda, "Remover agenda" (`DELETE /app/agents/:id/calendar`). Sem
  agenda configurada, as ferramentas continuam publicadas, mas respondem que a equipe retorna o contato, sem
  erro e sem marcar nada.
- **Desligar para todos**: `CRM_TOOLS_ENABLED=false` (o `/mcp` passa a responder 404). Os agentes seguem
  atendendo, sem dados do CRM nem agenda.
- **Voltar o código**: redeploy da tag anterior (seção 4). A tabela `agent_calendar_config` (migration
  `0025`) fica no banco e é ignorada pelo código antigo; não é preciso desfazer a migration.
- Eventos já criados no Bitrix24 **não são apagados** pelo rollback: o agente nunca cancela nem remarca. Se
  for preciso, remova-os à mão no Calendário (o título é `Agendamento: <nome do cliente>`).

### Problemas conhecidos

- Se o Bitrix24 demorar mais de ~10 s para criar um evento, o agente pode dizer "indisponível" e o evento
  ainda ser criado depois. Antes de criar, o servidor relê a agenda e a idempotência cobre 15 minutos, mas
  confira duplicados no Calendário do usuário em reclamações de "marcou duas vezes".
- Não há proteção do Bitrix24 contra choque de horário: a garantia é do app (lock por usuário no Redis).

## 10. Treinamentos: expiração, tags e listagem

Spec: `training-expiration`, `training-tags`, `training-listing` (change `treinamentos-expiracao-tags-paginacao`).

### Como funciona

- O cliente define, por treinamento manual, uma data de expiração (opcional) e tags. Não vale para treinamentos
  gerados pela função (`managed`).
- O job `training-expiry` (`*/15`, lock `job:training-expiry`) pega até 50 vencidos por execução, do mais antigo
  ao mais novo. Para cada um, sob o lock do agente: apaga no GPTMaker (já ausente conta como apagado; agente
  `OUT_OF_SYNC` não chama nada), grava `status = EXPIRED` + `expired_at` e descarta documento e imagem.
- Expirado **não conta** no limite do plano, aparece na lista com o selo "Expirado", não é editável nem
  reenviável, e a sincronização (`training-sync`) o ignora.
- `GET /app/agents/:agentId/trainings` é paginada (padrão 20, máx. 100) e aceita `q`, `type`, `status` e `tags`.
  O formato da resposta mudou (`trainings`, `usage`, `page`, `availableTags`).

### Conferir

- Vencidos que ainda não expiraram:
  `select id, agent_id, expires_at from training where expires_at <= now() and expired_at is null and deleted_at is null and managed = false order by expires_at;`
- Falhas do job: log do worker `treinamento vencido não pôde ser expirado` (traz `trainingId`) e
  `expiração de treinamentos falhou` (`alert: true`). Falha no GPTMaker é retentada sozinha na execução seguinte.
- Mais de 50 vencidos de uma vez escoam em ~50 por 15 min.

### Agir

- Antecipar a expiração de um item: `update training set expires_at = now() where id = '<id>';` e esperar a
  próxima execução (ou aguardar o `*/15`).
- Cancelar a expiração: `update training set expires_at = null where id = '<id>' and expired_at is null;`
  (antes de o job rodar). **Expirado não volta**: é preciso criar o treinamento de novo.

### Deploy e rollback

- A migration `0027` só adiciona (3 colunas, valor `EXPIRED` no enum, 2 índices). Ela roda no start da API.
- Instâncias antigas não conhecem `EXPIRED`: conclua o deploy de **todas** as instâncias (API e worker) antes de
  haver treinamentos expirando. Em produção, nada expira antes de o primeiro cliente definir uma data.
- Voltar o código é seguro; o valor `EXPIRED` do enum não sai do banco. Se já existirem expirados, o código
  antigo os mostra com um status que não conhece: ajuste à mão (`update training set status = 'FAILED' ...`) ou
  avance a versão.

## 10. Conexões MCP do cliente

Detalhes de uso em `docs/gptmaker-mcp.md` (seção "Conexões MCP do cliente").

- **Conexão em `Com erro` ("A conexão não foi encontrada")**: alguém removeu a conexão no painel do GPTMaker. Orientar o cliente a remover e criar de novo (o app trata `404` do GPTMaker como já removida).
- **"Não foi possível conectar ao servidor MCP" (422 ou 503)**: URL inacessível pela internet, transporte errado (`SSE` × `STREAMABLEHTTP`) ou cabeçalho de autenticação incorreto. O app não guarda a conexão que falhou ao criar.
- **Conexão sobrando no GPTMaker**: se a remoção da conexão antiga falhar após uma edição, o log traz `conexão MCP sem uso não removida` com o `mcpId` (nunca cabeçalhos). Remover manualmente pelo painel do GPTMaker, se necessário.
- Os logs desse módulo nunca contêm URL, cabeçalhos nem corpo de resposta; só a categoria do erro.
- **Conexão MCP de agente de motor interno em `Precisa autorizar de novo` (`REAUTH_REQUIRED`)**: o provedor OAuth recusou a renovação (autorização revogada ou expirada) ou o servidor recusou o token. As ferramentas deixam de ser oferecidas ao agente. Pedir ao cliente para abrir o agente → Conexões MCP → "Autorizar". Se a janela abrir e não concluir, ver `autorização OAuth MCP` nos logs (só a categoria do erro) e conferir que `API_PUBLIC_URL/oauth/mcp/callback` é acessível pela internet e que o servidor oferece OAuth com registro automático. Mais em `docs/mcp-motor-interno.md`.

## 11. Notificações em massa (campanhas)

Aba **Notificações** do backoffice (`/admin/notifications`). Spec: `backoffice-broadcast-notifications`.

### Como disparar

1. **Nova campanha**: título (uso interno, não vai ao cliente) e o texto em português (obrigatório). Inglês e
   espanhol são opcionais; portal sem texto no idioma dele recebe o de português. A mensagem sai com o prefixo
   "ThinkFlow AI:" e aceita BB-code do Bitrix24.
2. **Público**: _Aplicar filtro_ monta a lista (só portais `ACTIVE`) e substitui a lista atual; _Adicionar portal
   à mão_ busca por domínio ou código (aceita qualquer portal não desinstalado, inclusive suspenso). Dá para
   filtrar e depois remover ou acrescentar portais. O atalho **Instalou e não ativou o trial** marca "trial não
   ativado" + "instalado há pelo menos 1 dia".
3. **Revisar e enviar** abre o resumo (total, portais por idioma, quem cai no texto em português). Só `ADMIN`
   envia; `SUPPORT` consulta. O envio é auditado (`broadcast.sent` na tela **Auditoria**).

"Trial não ativado" = portal **sem linha em `subscription_state`**, linha que só nasce com o evento
`subscription.trial_started` da plataforma. Por isso o corte de 1 dia: quem acabou de ativar, com o evento ainda
em trânsito, aparece como "não ativado". A lista mostra a assinatura e a data de instalação de cada portal.

### Como o envio anda

- Cada portal vira uma linha de `notification_log` (`type = 'BROADCAST'`, `broadcast_id`) e sai pelo job
  `notification-dispatch`, para os destinatários que o administrador do portal escolheu; sem nenhum, os
  administradores vistos e quem instalou o app (portal que nunca configurou nada cai neste caso).
- O job manda os avisos urgentes (crédito, pagamento) **antes** e no máximo **25 linhas de campanha por
  execução** (a cada 30 s). Uma campanha de 500 portais leva cerca de 10 minutos; a aba **Histórico** mostra os
  portais como _pendentes_ enquanto isso (botão _Atualizar_).
- Clicar duas vezes ou reenviar após erro não duplica: a tela usa a mesma chave enquanto o conteúdo não muda, e a
  campanha tem no máximo uma linha por portal. Duas campanhas diferentes com o mesmo texto **podem** chegar ao
  mesmo portal.

### Falhas (`FAILED`)

O detalhe da campanha mostra o motivo por portal (`last_error`):

- `app desinstalado`: o portal desinstalou depois do envio.
- `nenhum destinatário ativo`: ninguém ativo para receber (sem destinatários, sem administradores vistos e o dono
  do token inativo).
- `recusado para todos`: o Bitrix24 recusou o aviso para todos os usuários.
- Outro texto: erro de integração depois de 10 tentativas (espera de 1 min até 1 h entre elas) ou erro
  definitivo do Bitrix24.

Não há reenvio de uma linha: para tentar de novo, crie **nova campanha** escolhendo à mão os portais que
falharam. Na dúvida, consulte (somente leitura):

```sql
select b.title, n.status, count(*)
from broadcast b join notification_log n on n.broadcast_id = b.id
group by b.title, n.status;
```

### Deploy e rollback

- A migration `0029` só adiciona (valor `BROADCAST` no enum `notification_type`, tabela `broadcast`, coluna e
  índice em `notification_log`). Ela roda no start da API.
- Conclua o deploy de **todas** as instâncias (API e worker) antes do primeiro disparo: um worker antigo não
  prioriza os avisos urgentes sobre as campanhas.
- Voltar o código é seguro; o valor do enum e a tabela ficam no banco sem efeito.

### Avisos automáticos (regras)

Aba **Notificações → Avisos automáticos** (`/admin/notifications`). Spec: `automatic-notifications`. Diferente da
campanha, o aviso sai sozinho: o job `automatic-notifications` (de hora em hora, minuto 5, com lock) avalia cada
regra ativa e enfileira o aviso em `notification_log`, que o `notification-dispatch` entrega.

- **Tipos**: _Ativar o trial_ (portal `ACTIVE` sem linha em `subscription_state`, instalado há N dias) e
  _Vencimento da fatura_ (assinatura manual ou Stripe `active`/`trialing`, sem cancelamento agendado, com o fim do
  período em até N dias). Pode haver várias regras por tipo (primeiro e segundo aviso), mas não duas com os mesmos
  dias.
- **Uma vez só**: o trial sai uma vez por regra e portal; o vencimento, uma vez por regra e período (a renovação
  libera o aviso do próximo). Regra criada depois vale também para portais antigos já dentro do prazo: a tela
  mostra, ao editar, quantos portais ela alcançaria agora. Só `ADMIN` cria, edita, exclui e liga/desliga.
- **Texto**: pt-BR obrigatório, en e es opcionais (sem o idioma, sai em português). Marcadores: `{{dias}}` (já com a
  unidade, "3 dias"), `{{data}}` (fim do período) e `{{portal}}`; no trial só `{{portal}}`. Marcador desconhecido é
  recusado ao salvar.
- **Desligar num portal**: ficha do portal → _Avisos automáticos_. Vale só para ele; a regra desligada para todos
  aparece como tal e não dá para ligá-la ali.
- **Aviso que não saiu**: confira, nesta ordem, (1) a regra está ativa e não desligada no portal; (2) o portal está
  `ACTIVE` e se encaixa (trial: sem `subscription_state`; vencimento: `status`, `cancel_at` e `period_end`);
  (3) já existe a linha em `notification_log` (a chave é `rule:<id>` ou `rule:<id>:<period_end>`) e, se for
  `FAILED`, o `last_error`:

```sql
select type, dedupe_key, status, attempts, last_error, created_at
from notification_log
where tenant_id = '<id do portal>' and type in ('TRIAL_ACTIVATION', 'INVOICE_DUE')
order by created_at desc;
```

- **Transição**: a migration criou duas regras de vencimento (3 e 1 dia) com os textos do antigo aviso fixo. O evento
  `subscription.period_ending` da plataforma continua chegando e é aceito, mas não gera mais aviso. No primeiro
  ciclo depois do deploy, portal que já recebeu o aviso antigo (`PERIOD_ENDING`) do período em curso pode receber
  **mais um** aviso de vencimento, uma vez: as chaves dos dois mecanismos são independentes.
- **Dois prazos ao mesmo tempo**: se mais de uma regra de vencimento já cobre o portal (regra criada tarde, aviso
  atrasado), sai só a de menor prazo. O vencimento exige pelo menos 1 dia.

## 12. Modelos internos (OpenRouter): câmbio e divergência de preço

Backoffice → **Modelos**. Spec: `openrouter-models`. Com o motor interno ligado (`INTERNAL_ENGINE_ENABLED=true`, staging
e produção), o modelo interno vale para o portal com plano e liberação (seção 11). Desligado (o padrão do código), só é
cadastrado e liberado por portal: não é atribuível a agente, não aparece no portal e nunca vai ao GPTMaker.

- **Parâmetros de preço** (botão no topo da tela): valor de 1 crédito (R$), câmbio USD→BRL, margem, tokens médios
  de entrada/saída. O câmbio é **manual**: confirmar o do dia antes de cadastrar ou reajustar modelos. Mostra autor
  e data da última alteração; "Ainda no valor de partida" indica que ninguém confirmou. Só `ADMIN` altera. É só
  sugestão: o custo em créditos gravado é decisão do operador.
- **Divergência de preço**: a lista compara o preço gravado com o catálogo atual do OpenRouter (cache de 5 min).
  O valor gravado nunca muda sozinho. Para acertar, usar **Atualizar preço** (mostra gravado × atual e a nova
  sugestão; o custo em créditos só muda se o operador informar, e isso entra no histórico de custo).
- **Catálogo indisponível** (`OPENROUTER_CATALOG_UNAVAILABLE`, 503): o OpenRouter não respondeu e não há cópia de
  até 24 h; o resto da tela segue. Tentar de novo em instantes. Com cópia antiga, a tela avisa que está desatualizada.
- **Restrição por portal**: botão **Portais**. Com a restrição ligada, só os portais da lista (e cujo plano permite
  o modelo) o enxergam; desligar preserva a lista. Alterações são auditadas (`model.tenant_access_changed`).
- Auditoria: `model.created`, `model.price_refreshed`, `pricing_settings.updated`.

## 11. Motor interno (agentes com modelo OpenRouter)

Spec: `internal-engine`. O agente cujo modelo é do provedor `openrouter` responde pelo motor interno: sem espelho
no GPTMaker (`agent.gptmaker_agent_id` nulo), histórico próprio e débito fixo por resposta.

### Ligar num ambiente

1. `INTERNAL_ENGINE_ENABLED=true` e `OPENROUTER_API_KEY` no `.env` do backend (API **e** worker) e reiniciar os dois.
   Sem a chave, toda resposta do motor falha com erro permanente e vai para atendente (nada é debitado).
2. Backoffice → **Modelos**: cadastrar o modelo interno, liberar para o portal e conferir o plano do portal.
3. No portal, trocar o modelo do agente (a tela pede a confirmação do aviso de contexto) e conversar no canal.
4. **Staging e produção rodam com o motor ligado.** Desligado, modelo interno não é atribuível nem aparece no portal;
   agentes já internos deixam de poder ser criados, mas os que existem continuam sendo respondidos pelo gate pelo
   `provider` do modelo.

### Nota de resumo na transferência

Spec `agent-handoff-note`. A nota é publicada dentro da conversa, como mensagem de sistema do bot. **Ainda falta
confirmar no staging que o contato externo não a recebe**: até lá, ligar só no staging e manter
`HANDOFF_NOTE_ENABLED=false` na produção.

- No log do worker: `nota da transferência publicada` (o Bitrix24 aceitou), `nota da transferência recusada pelo
  Bitrix24` (com o código do erro; `ACCESS_DENIED` indica que o bot já não está no chat, por exemplo numa conversa que já
  estava com um operador) ou `nota da transferência:
  agente sem bot`. Sem nenhuma linha: conferir a chave, o motor do agente (só interno) e o deploy.

- A nota é gerada e publicada **antes** de a conversa passar ao operador (depois disso o bot já saiu do chat): a
  transferência espera o resumo, no máximo 10 s pelo modelo.
- `HANDOFF_NOTE_ENABLED` (padrão `false`): liga o pedido da nota. Desligar é o rollback.
- `HANDOFF_NOTE_MODEL` (padrão `anthropic/claude-haiku-5.5`): cadastrar em Backoffice → **Modelos** (não precisa
  liberar a portal). Sem cadastro, o custo vai só para o log (`modelo do resumo fora do catálogo`).
- Sem retentativa: falhas ficam no log como `nota da transferência falhou` ou `resumo falhou; nota sem IA`, sem texto.

### Limites e variáveis

| Variável                          | Padrão | Efeito                                                           |
| --------------------------------- | ------ | ---------------------------------------------------------------- |
| `ENGINE_DAILY_LIMIT_PER_AGENT`    | 1000   | respostas/dia por agente (dia no fuso do agente)                 |
| `ENGINE_DAILY_LIMIT_PER_TENANT`   | 5000   | respostas/dia por portal                                         |
| `ENGINE_MAX_TOOL_ROUNDS`          | 5      | ciclos de ferramenta por resposta (ver seção 15)                 |
| `ENGINE_MAX_OUTPUT_TOKENS`        | 2000   | tokens de saída por resposta                                     |
| `ENGINE_HISTORY_RETENTION_DAYS`   | 90     | retenção do histórico (job `conversation-retention`)             |
| `ENGINE_TOOL_CALL_RETENTION_DAYS` | 30     | retenção dos registros de ferramenta (job `tool-call-retention`) |
| `OPENROUTER_CHAT_TIMEOUT_MS`      | 60000  | tempo máximo de uma chamada ao modelo                            |

Ao estourar o limite diário o cliente recebe uma mensagem fixa **uma vez por diálogo**; depois o diálogo vai ao
atendente (se a transferência do agente está ligada) ou o agente cala no período. O `maxDailyMessages` do próprio
agente usa a ação escolhida na tela (pausa de 30 s a 1 h, parar no dia, transferir). Chaves no Redis:
`engine:count:*`, `engine:block:<agente>`, `engine:notice:*` (expiram sozinhas).

### Sessão do diálogo e histórico

O Bitrix reaproveita o mesmo `dialogId` quando a conversa é fechada e reaberta. No evento `ONIMBOTV2JOINCHAT` o
canal grava `dialog_state.session_started_at` (só avança se a marca for nula ou tiver mais de 60 s; repetição
imediata do evento não muda nada). O motor interno envia ao modelo só as mensagens e os resultados de ferramenta
**posteriores** a essa marca; nada é apagado, a retenção de 90 dias vale para tudo. Diálogo sem marca (anterior ao
recurso) e a conversa de teste do agente usam o histórico inteiro.

O resultado das ferramentas que terminaram bem fica em `conversation_message` (papel `TOOL`, cifrado, truncado em
2000 caracteres, sem argumentos) e volta ao modelo num bloco do prompt de sistema, para ele não repetir a consulta.
Para ver a marca de um diálogo: `select session_started_at from dialog_state where dialog_id = 'chat12600';`.

### Conversas e rastro da resposta

Cada resposta do motor interno numa **conversa real** (o chat de teste não grava) deixa uma linha em
`engine_response_trace` (spec `agent-response-trace`): os trechos da base de conhecimento enviados ao modelo
(treinamento, distância e texto) e as ferramentas executadas (origem, nome, argumentos, retorno, resultado e duração).
`knowledge` e `tools` são JSON cifrado (`FieldCipher`) e truncado (2000 caracteres por argumento, retorno e detalhe;
1000 por trecho); `truncated` marca o corte. Uma resposta sem trecho nem ferramenta também grava o rastro, com as duas
listas vazias: **ausência de linha** significa resposta anterior ao recurso (não há histórico retroativo) ou já apagada.

- **Retenção**: a linha tem FK em cascata com a mensagem do assistente, então sai junto com ela pelo job
  `conversation-retention` (`ENGINE_HISTORY_RETENTION_DAYS`, 90). Não há job nem variável próprios.
- **Nome do contato**: `dialog_state.contact_name` (cifrado) guarda o `chatName` do Bitrix da última resposta do canal e
  alimenta a lista de conversas. A mesma rotina o anula quando o diálogo fica sem nenhuma mensagem; o resto do
  `dialog_state` não é tocado. Diálogo antigo fica sem nome até o contato escrever de novo.
- **Gravar é de melhor esforço**: não espera nem derruba a resposta. Se o banco falhar, o aviso é
  `rastro da resposta não gravado` ou `nome do contato não gravado` no log (sem conteúdo) e a conversa segue.
- **Limite aceito**: o retorno de uma API do cliente fica no rastro. O sistema nunca grava o token da intenção, os
  cabeçalhos nem a URL, mas se a própria API ecoar um segredo no corpo, ele aparece (cifrado, truncado) no rastro.
- Para conferir uma resposta sem tela: `select assistant_message_id, message_id, created_at from engine_response_trace
where dialog_key = '<tenantId>:chat12600' order by created_at desc;` (o conteúdo é cifrado; a leitura é pela tela).

### Custo e margem

- `engine_usage` guarda tokens e custo estimado (preço gravado do modelo × tokens) por resposta; o débito do cliente
  continua o custo fixo do modelo. Consulta: `select model_id, sum(estimated_cost_usd) from engine_usage where created_at > now() - interval '1 day' group by 1`.
- Métrica `engine_margin_loss_total{model}` (worker, `:9464/metrics`): respostas cujo custo estimado em reais superou
  o valor dos créditos debitados (câmbio e valor do crédito de **Parâmetros de preço**). Subindo ⇒ reajustar o custo
  em créditos do modelo em Backoffice → Modelos. Também há log `alert: true` por ocorrência.

### Falhas

- `OPENROUTER_API_KEY` ausente/recusada (`UNAUTHORIZED`), pedido recusado (`VALIDATION`, ex.: modelo sem suporte a
  `data_collection = deny`) ou resposta inválida: erro **permanente**, vai direto à DLQ e o diálogo ao atendente.
- 429, 5xx e tempo esgotado: **transitórios**, seguem a retentativa da fila e depois a DLQ. Circuito aberto após 5
  falhas seguidas: as chamadas falham rápido por 30 s.
- Nada é debitado em nenhum caso de falha. Agente `engine = gptmaker` sem id no GPTMaker (modelo caiu para o padrão
  depois de downgrade): `NOT_CONFIGURED`; trocar o modelo do agente no portal cria o espelho.

### Privacidade

O texto das conversas fica em `conversation_message` cifrado (`FieldCipher`) por 90 dias e nunca vai a log. Toda
chamada ao OpenRouter envia `provider.data_collection = deny`. Política de privacidade/aviso ao cliente final (LGPD)
ainda pendente de definição do dono do produto.

## 13. Visão do agente no backoffice

Página somente leitura em `/admin/tenants/<portal>/agents/<agente>` (aberta pelo nome do agente no detalhe do portal),
para qualquer operador autenticado, com três abas: Configuração, Conteúdo treinado e Uso e custo. Não há nenhuma ação
sobre o agente (pausar, editar etc. ficam para uma change futura).

- **Endpoints**: `GET /admin/tenants/:id/agents/:agentId` (ficha + treinamentos, intenções e funções) e
  `GET /admin/tenants/:id/agents/:agentId/usage?from=AAAA-MM-DD&to=AAAA-MM-DD` (padrão: últimos 30 dias; máximo 92).
- **Auditoria**: cada abertura da ficha grava `agent.view` (operador, portal e agente; nunca o conteúdo lido) em
  Auditoria → filtro "Leitura de agentes". Se a gravação falhar, a ficha **não é entregue** (503 `AUDIT_UNAVAILABLE`, log
  `auditoria agent.view não gravada`): tratar como falha do banco, não liberar o conteúdo por outro caminho. A consulta de
  uso não audita (só números).
- **O que a ficha mostra**: comportamento, perfil, horário, settings, tipo/estado/tags/expiração dos treinamentos
  (nome do documento ou só o domínio do site; nunca o texto, a URL completa nem a chave do storage), intenções (nome e
  quando usar; nunca cabeçalhos nem URL) e a função aplicada. O texto das conversas **não** é exibido (LGPD pendente).
- **Uso e margem**: dias em horário de Brasília. Margem = créditos debitados × valor do crédito − custo estimado (US$ ×
  câmbio), só de conversas reais; o teste do agente aparece à parte. Usa o câmbio e o valor do crédito **de hoje**
  (Modelos → parâmetros de preço), então mudar esses valores reprecifica o histórico exibido. Estorno e ajuste não entram.
  Agente do GPTMaker mostra "sem medição".

## 14. Base de conhecimento do motor interno (pgvector)

Agente de modelo interno (OpenRouter) consulta os treinamentos de **texto** em uma base própria no Postgres (spec
`agent-knowledge-base`). Site, vídeo e documento não são consultados nesse motor; a imagem do texto não é enviada ao cliente.

- **Imagem do Postgres**: `infra/postgres/Dockerfile` (`postgres:16-alpine` + pgvector, mesma base e mesmo volume de
  antes; **não** trocar para a imagem Debian do pgvector, porque a ordenação de textos muda e índices corrompem).
  Dev: `docker compose -f infra/docker-compose.yml up -d --build postgres`. Testes de integração: o Vitest constrói
  `gptmaker-postgres:test` sozinho (precisa de Docker). Produção/staging: o workflow `Release` publica
  `ghcr.io/<dono>/gptmaker-postgres:pg16-pgvector0.8.0` (tag estável; o cache mantém o mesmo digest, então um deploy comum
  não recria o contêiner do banco).
- **Primeira subida no staging (ensaio obrigatório antes da produção)**: 1) backup do banco (`pg_dump`); 2) deploy do
  `develop`; 3) `docker compose ... ps` com o Postgres saudável e `psql -c '\dx'` mostrando `vector`; 4) a migration
  `CREATE EXTENSION IF NOT EXISTS vector` roda no start da API; 5) criar um texto num agente interno e conferir que ele
  passa a "Pronto" e é usado na resposta. Rollback: voltar a tag anterior do compose; a extensão e a tabela
  `training_chunk` ficam e são ignoradas pelo código antigo.
- **Como indexa**: criar/editar um texto grava `PROCESSING` e publica `knowledge.index`; o worker gera o vetor
  (`EMBEDDING_MODEL`, 1536 dimensões, mesma `OPENROUTER_API_KEY`) e marca `DONE`. A varredura do worker (a cada minuto)
  refaz o que ficou parado: texto em processamento há mais de 3 minutos e os textos de um agente que acabou de trocar
  para o motor interno. Passa a `FAILED` em erro permanente ou depois de 1 dia sem conseguir.
- **Reenfileirar manualmente**: basta o texto estar `PROCESSING` com `updated_at` antigo (a varredura o pega); para um
  `FAILED`, o cliente usa "Tentar de novo" na tela ou edita o texto.
- **Métricas/logs**: `knowledge_index_total{outcome}` (indexed, skipped, stale, retry, failed),
  `knowledge_search_failures_total` (a busca falhou e a resposta saiu sem trechos; o log traz só a categoria do erro,
  nunca a pergunta). Custo do embedding: `engine_usage.embedding_tokens` e `embedding_cost_usd` (somado ao custo estimado
  da resposta, logo entra na margem).
- **Ajustes por ambiente**: `KNOWLEDGE_TOP_K` (padrão 4), `KNOWLEDGE_MAX_DISTANCE` (padrão 0,6; menor = mais exigente),
  `EMBEDDING_MODEL`, `EMBEDDING_TIMEOUT_MS`, `EMBEDDING_PRICE_USD_PER_TOKEN`. Trocar de modelo de embedding com outra
  dimensão exige migration e reindexação (`embedding_model` fica gravado em cada trecho).
- **Voltar para o GPTMaker**: os textos feitos enquanto o agente era interno **não** são enviados ao GPTMaker ao voltar
  (e os apagados localmente podem voltar da sincronização). O portal avisa isso na troca; a decisão de reenviar fica para o
  dono do produto.

## 15. Intenções e CRM no motor interno

Spec: `agent-engine-tools` (change `motor-intencoes-crm`). O agente de motor interno executa as intenções ativas e
consulta o CRM como ferramentas do modelo; agente do GPTMaker não muda de caminho. Tudo só age com
`INTERNAL_ENGINE_ENABLED=true` (ligado em staging e produção).

- **O que o modelo recebe**: uma ferramenta por intenção ativa do agente (`BITRIX` ou `WEBHOOK`, nome `<nome>_<6 do id>`)
  e, com o acesso ao CRM habilitado, `consultar_cliente`, `negocios_do_cliente` e `etapas_do_funil` (sem as de agenda).
  A cada mensagem o motor refaz a leitura pelo tenant e pelo agente da conversa; intenção de outro agente ou portal
  responde "ferramenta inexistente". O resultado das ferramentas **não** vai ao histórico nem ao log: só a mensagem do
  cliente e a resposta final são gravadas.
- **Intenções e CRM sem espelho**: criar, editar, ativar e apagar intenção de agente interno grava só no banco (sem
  chamar o GPTMaker). Habilitar o CRM leva o acesso a `CONNECTED` na hora, sem credencial, intenção de sistema nem MCP;
  desabilitar vale na mensagem seguinte. A publicação de função do agente continua recusada (`AGENT_WITHOUT_GPTMAKER`,
  a publicação fica `FAILED`).
- **Chamada de saída (intenção `WEBHOOK`)**: vai do worker, por `ApiIntentionCaller`, com os limites de 10 s no total,
  64 KiB de resposta (truncada, o modelo recebe o aviso) e no máximo 3 redirecionamentos. O endereço é validado na
  conexão, em cada endereço resolvido e em cada redirecionamento (`isBlockedAddress`, em `shared/http/`): loopback,
  rede privada, link-local (inclui metadados em nuvem), CGNAT, multicast e os equivalentes IPv6 (mapeado, NAT64,
  6to4, `fe80::/10`, `fec0::/10`) são bloqueados. Redirecionamento não leva os cabeçalhos do cliente a outro destino.
- **Tempos de ferramenta** (`TOOL_TIMEOUTS_MS`): CRM 11 s e API do cliente 11 s (cobrem os 10 s do `ToolRunner` e do
  chamador) e ação do Bitrix24 20 s. Estourou: o modelo recebe um aviso e responde sem o resultado; a ação do Bitrix24 não é
  cancelável, mas repetir a mesma chamada no mesmo diálogo não executa de novo (deduplicação por 5 minutos). O limite de
  60 consultas ao CRM por minuto e por agente soma motor interno, MCP e intenção de sistema.
- **Quando uma intenção `WEBHOOK` falha** (o cliente ouve "a equipe vai dar continuidade"; o motivo **nunca** vai ao modelo):
  1. Log do worker: `dc logs --since 1h backend-worker | grep 'chamada de API da intenção'`. Traz só `method`, `host`,
     `status`, `durationMs` e, em falha, `failure`: `BLOCKED` (endereço interno ou que resolve para um; é o esperado
     para URL de rede privada), `INVALID_URL`, `TIMEOUT`, `NETWORK`, `TOO_MANY_REDIRECTS` ou `HTTP_ERROR` (status 4xx/5xx
     da API do cliente). Cabeçalho, parâmetro, corpo, caminho e URL completa não são registrados.
  2. Conferir a intenção na tela (URL, método, `{{campo}}` usados) e testar a API do cliente por fora com os mesmos dados.
  3. Em conversa de teste a API não é chamada (resposta simulada): para testar de verdade, usar um canal real.
  4. Paridade com o GPTMaker é aproximação (`design.md` D5, montagem de `{{campo}}` e das opções de geração
     automática): se o cliente relatar diferença, comparar a requisição recebida pela API dele com a do GPTMaker.
- **Métricas** (worker, `:9464/metrics`; sem rótulo de portal, agente, URL ou nome de intenção):
  `engine_tool_calls_total{kind,outcome}` (`kind`: `bitrix`, `api`, `crm`, `unknown`; `outcome`: `ok`, `invalid`,
  `not_found`, `not_identified`, `simulated`, `unavailable`, `rate_limited`, `timeout`, `failed`) e
  `engine_tool_duration_seconds{kind}`. Subida de `timeout` em `api` ⇒ API de cliente lenta; `unknown/not_found` ⇒ modelo
  chamando ferramenta que não existe; `crm/rate_limited` ⇒ agente passando de 60 consultas por minuto. Para achar o
  portal, usar o `traceId` do log (a métrica não o identifica).
- **Conferir se o agente chamou a ferramenta** (spec `engine-tool-call-log`): no backoffice, Portais → o portal → o
  agente → aba **Chamadas de ferramenta**. Cada linha é uma ferramenta executada, com data, origem, nome, resultado,
  duração, se foi conversa real ou teste e a chave da mensagem (a mesma da linha de `engine_usage`). O resumo no topo
  conta por origem e resultado no período; filtre por resultado `Falha` ou `Tempo esgotado` para achar problema. Se o
  agente diz "registrei" e não há chamada com origem `Bitrix24` e resultado `Sucesso` naquele horário, ele só
  prometeu: revisar o comportamento e as intenções do agente. A tela **não** mostra argumentos, retorno nem o texto da
  conversa, e consultar não grava `agent.view`. Chamada a ferramenta que não existe aparece sem nome. Agente do
  GPTMaker não tem registro (a aba avisa). Os registros são apagados após `ENGINE_TOOL_CALL_RETENTION_DAYS` (30) pelo
  job `tool-call-retention`; gravar é de melhor esforço, então uma linha pode faltar se o banco falhar na hora (aviso
  `registro de ferramenta não gravado` no log). O log `ferramenta executada` traz os mesmos dados para quem tem acesso
  ao servidor.
- **Modelo sem suporte a ferramentas**: o catálogo não informa quais aceitam `tools`. Agente com ferramentas cujo modelo
  recusa o pedido falha na primeira mensagem com `EngineError NOT_CONFIGURED` ("o modelo não aceita ferramentas"):
  permanente, vai à DLQ, o diálogo segue a um atendente e nada é debitado. Trocar o modelo do agente resolve.
- **Ciclos esgotados** (`ENGINE_MAX_TOOL_ROUNDS`): o modelo pediu ferramenta além do teto; `EngineError NOT_READY`,
  sem resposta, histórico nem débito.
- **Voltar o agente ao GPTMaker**: as intenções criadas só localmente e o acesso ao CRM habilitado no motor interno **não**
  são publicados no espelho (editar a intenção responde 409 `INTENTION_NOT_SYNCED` e o CRM aparece "conectado" sem as
  ferramentas). A decisão de republicar está em aberto (`design.md`, Open Questions).

## 11. Inatividade do agente (motor interno)

### Como funciona

- O portal configura, por agente, até 3 degraus (minutos → enviar mensagem ou transferir) na tela do agente, seção
  **Inatividade** (só aparece com modelo interno). A configuração fica em `agent.inactivity_rules`.
- O relógio de cada diálogo está em `dialog_state`: `last_agent_reply_at` (última resposta do modelo entregue ao
  cliente; nulo = sem contagem) e `inactivity_step` (degraus já cumpridos). A mensagem do cliente zera os dois; o aviso
  do sistema (limite diário, sem débito), o aviso de fora do horário e o de falta de crédito não iniciam contagem.
- O job `agent-inactivity` (todo minuto, lock `job:agent-inactivity`) lê até 5 páginas de 200 diálogos por execução,
  do mais antigo ao mais novo. Precisão de cerca de 1 minuto; worker parado ⇒ o degrau sai quando voltar, dentro de 24 h.
- Não dispara com atendimento humano ativo, agente inativo, portal fora de `ACTIVE`, fora do horário de funcionamento
  (adia; passadas 24 h da resposta, descarta) nem para agente do GPTMaker. Com vários degraus vencidos executa só o de
  maior prazo.
- A mensagem sai pelo bot do agente, sem débito, e é gravada no histórico como fala do assistente. A transferência
  usa o mesmo caminho da transferência pedida pelo agente (`HumanHandoff.start`).

### Conferir

- **Métrica** (worker, `:9464/metrics`): `agent_inactivity_steps_total{action,outcome}` (`action`: `SEND_MESSAGE`,
  `TRANSFER`; `outcome`: `sent`, `transferred`, `refused`, `lost-claim`, `retry`). Subida de `retry` ⇒ Bitrix24 instável;
  `refused` ⇒ diálogo que o Bitrix recusou (ex.: sem bot do agente), sem nova tentativa.
- **Logs** (`degrau executado`, `varredura de inatividade concluída`) trazem só ids e o número do degrau, nunca o texto.
- **SQL** de um diálogo (ajuste o id): `select last_agent_reply_at, inactivity_step, human_active from dialog_state
where tenant_id = '<tenant>' and dialog_id = '<chatNNN>';`

### Agir

- O cliente reclama de mensagem "ainda está por aí?" indevida: conferir se `last_agent_reply_at` é anterior à última
  mensagem dele (o zeramento acontece na recepção do webhook; falha dele só gera aviso `contagem de inatividade não
zerada` no log). Desligar para o agente: remover os degraus na tela (ou `update agent set inactivity_rules = null`).
- Para parar tudo de uma vez, remover o job do worker (não há flag de ambiente); as colunas são aditivas e podem ficar.
