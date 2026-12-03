# Notificações em massa no backoffice — design

Data: 2026-12-03 · Status: rascunho para aprovação

## Intenção e porquê

Hoje há clientes que instalam o app e não ativam o trial, e não existe forma de falar com eles. O
operador do backoffice precisa escrever uma notificação e dispará-la para um grupo de portais (ou
para um só). A necessidade imediata é recuperar quem instalou e não ativou o trial. O mecanismo
tem de servir também para avisos futuros, então a **campanha** (`broadcast`) é uma peça
reutilizável, e o grupo "trial não ativado" é só o primeiro filtro.

## Objetivos

- Aba **Notificações** em `/admin`: compor, escolher público, pré-visualizar, confirmar e disparar.
- Texto por idioma: pt-BR obrigatório; en e es opcionais. Portal sem tradução recebe em pt-BR.
- Público por **filtro** (combinável) ou por **seleção manual** de um ou vários portais (busca por
  domínio ou código). Dá para filtrar e depois ajustar a lista antes de disparar.
- Pré-visualização do alcance (quantidade e lista de portais) e confirmação explícita.
- Histórico por campanha: quem enviou, quando, filtro usado, total, enviados, pendentes, falhas, e
  o estado por portal (com o último erro).
- Entrega pela fila de avisos que já existe (`notification_log` + cron de 30 s).

## Não objetivos

- Agendamento, recorrência e disparo automático por evento (ex.: "3 dias após instalar"). A
  campanha foi pensada para que isso seja construído depois por cima, mas não entra agora.
- Outros canais (e-mail, WhatsApp, banner dentro do app), modelos salvos, segmentação por usuário
  do portal, cancelar uma campanha já em envio.

## Anti-objetivos (seria falha mesmo funcionando)

- Disparar para o público errado sem o operador ter visto quem é.
- Mandar a mesma campanha duas vezes ao mesmo portal (duplo clique, retentativa de rede).
- Um operador sem papel ADMIN conseguir disparar.

## Restrições

- Segue as convenções do repositório: módulo só importa outro módulo por `index.ts` (depcruise),
  todo dado filtrado por tenant no que é por tenant, migration nova via `db:generate` (nunca
  editar as existentes), textos de erro em português, testes em português.
- `notification_type` é um enum do Postgres; adicionar valor é uma migration.
- Destinatários de cada portal seguem a regra atual do `NotificationService`: os escolhidos pelo
  administrador que estão ativos; sem nenhum, os administradores vistos e o dono do token. Para o
  caso de uso (portal que nunca configurou nada) a entrega vai para os administradores e para quem
  instalou o app.
- O backend não conhece o endereço do app dentro do portal, então a mensagem não leva link
  automático (o operador pode escrever um `[URL=...]` no texto).

## Abordagens consideradas

- **A. Campanha + reaproveitar a fila de avisos (escolhida pelo João).** Tabela `broadcast` e
  tipo `BROADCAST`; cada portal vira uma linha de `notification_log` ligada à campanha. Pouco
  código novo, entrega e retentativa já provadas, histórico direto. Custo: uma migration.
- **B. Sistema de disparo próprio.** Isolado, mas duplica entrega e retentativa e as duas
  divergem com o tempo. Descartada.
- **C. Sem tabela de campanha.** Mais enxuta, mas perde filtro usado, operador e totais, que são
  necessários para auditar e para evoluir. Descartada.

## Design

### Dados (migration nova)

- Enum `notification_type` ganha `BROADCAST`.
- Tabela `broadcast`: `id`, `idempotency_key` (único), `title` (interno, não é enviado), `messages`
  (jsonb `{ 'pt-BR': string, en?: string, es?: string }`), `audience_mode` (`FILTER` | `MANUAL`),
  `audience_filter` (jsonb, o filtro de partida, para registro), `tenant_count`, `created_by`,
  `created_at`.
- `notification_log` ganha `broadcast_id uuid null` (FK para `broadcast`, índice). `dedupe_key` da
  campanha = id da campanha, então o índice único existente `(tenant_id, type, dedupe_key)` já
  impede duplicar a campanha por portal.
- O texto é resolvido por portal na criação (idioma do tenant com queda para pt-BR) e gravado em
  `notification_log.message`, que é o que o despachante já envia.
- **Prioridade na fila compartilhada.** O despachante pega 50 linhas por execução, em série, e uma
  campanha de 500 portais levaria vários ciclos. Para não atrasar avisos urgentes (`CREDIT_ZERO`,
  `PAYMENT_FAILED`, `PERIOD_ENDING`), `dispatchPending` passa a ordenar os `BROADCAST` depois dos
  demais tipos e a limitar as campanhas a parte do lote (ex.: 25 das 50). É a única mudança no
  despachante. Consequência aceita: uma campanha grande leva alguns minutos e o histórico mostra
  linhas `PENDING` enquanto isso.

### Filtros do público (v1)

Sempre restritos a portais `ACTIVE`, combináveis (E):

- **Trial não ativado**: portal sem linha em `subscription_state` (nunca recebeu trial nem plano).
  Como a linha vem de eventos da plataforma (pode atrasar), esse filtro tem a opção **instalado há
  pelo menos N dias** (sugestão de padrão: 1 dia) para não pegar quem acabou de instalar ou de
  ativar. A pré-visualização mostra, por portal, a data de instalação e o status da assinatura
  (ou "nenhuma"), para o operador ver por que ele entrou.
- **Status da assinatura**: um ou mais de `trialing`, `active`, `past_due`, `cancelled`,
  `trial_expired`.
- **Saldo total zerado**: soma de `tenant_balance` (trial + plano + extra), a mesma que a lista de
  portais já mostra.
- **Sem agente ativo**.
- **Sem mensagens há N dias** (ou nunca): último `message_log.created_at` do portal, como na lista
  de portais.
- **Idioma** do portal (pt-BR, en, es).

Na seleção manual, qualquer portal que não esteja `UNINSTALLED` pode ser marcado (inclusive
suspenso), porque é uma decisão consciente do operador.

### Backend

- `schema/notifications.ts`: `broadcast` e a coluna nova. Migration gerada por `db:generate`.
- Contratos (`packages/contracts`, `admin.ts` ou arquivo novo): schemas zod de filtro, de
  pré-visualização, de criação (textos, `idempotencyKey`, `tenantIds`, filtro de registro) e as
  views de lista e de detalhe da campanha.
- `NotificationsModule`: novo método em `NotificationService` para enfileirar uma campanha numa
  transação (cria `broadcast` e as linhas de `notification_log`), exportado pelo `index.ts`.
- `BackofficeModule`: `BroadcastAdminService` e `BroadcastAdminController`
  (`admin/notifications`):
  - `POST audience/preview` com o filtro devolve a quantidade e a lista (id, domínio, código,
    idioma). Todos os operadores.
  - `POST broadcasts` (**só ADMIN**): valida textos, valida que os `tenantIds` existem e não estão
    desinstalados, limita o tamanho do público, grava a campanha e enfileira. Repetir o mesmo
    `idempotencyKey` devolve a campanha já criada sem enfileirar de novo. Auditado
    (`AuditService.record`, ação de envio de campanha, com texto e total).
  - `GET broadcasts` (lista com totais por status, agregando `notification_log`) e
    `GET broadcasts/:id` (por portal: status, tentativas, último erro). Todos os operadores.
- A resposta do `POST broadcasts` é imediata. O envio real sai pelo cron existente.

### Frontend (`/admin/notifications`)

- Item **Notificações** no menu do `admin-provider.tsx`.
- Tela de compor: título interno, abas ou campos pt-BR (obrigatório) / en / es, contador de
  caracteres.
- Escolha do público: modo filtro (os filtros acima) ou busca manual; a lista resultante aparece
  com caixas de seleção para ajustar.
- Resumo antes de enviar ("X portais, Y em en, Z em pt-BR com queda para pt-BR") e botão com
  confirmação. O botão fica desativado para quem não é ADMIN.
- Histórico de campanhas e detalhe por portal. Cliente de API em `lib/admin-api.ts` (ou arquivo
  novo ao lado), tipos vindos de `@gptmaker/contracts`.
- Funcionalidade nova leva testes de comportamento (Vitest + Testing Library).

### Fluxo

Operador escreve → define público (filtro e/ou manual) → pré-visualiza → ajusta → confirma →
`POST broadcasts` (com `idempotencyKey` gerada pela tela) → linhas `PENDING` → cron envia por
`im.notify.system.add` → histórico mostra `SENT` / `FAILED` por portal.

## Decisões minhas (não vieram da conversa; revise)

- Só ADMIN dispara; consulta e pré-visualização para todos os operadores.
- Prefixo fixo `[B]ThinkFlow AI[/B]:` antes do texto, igual aos demais avisos, para o cliente
  reconhecer a origem. BB-code do Bitrix é aceito no corpo.
- Limite de 1000 caracteres por idioma e de 500 portais por campanha.
- O público é calculado no momento do disparo (sem agendamento); o servidor grava o filtro só como
  registro e envia para a lista de `tenantIds` que a tela confirmou, sem reavaliar o filtro. A
  lista real de quem recebeu é o conjunto de linhas de `notification_log` da campanha, então a
  auditoria é exata mesmo se o operador ajustou a lista; `audience_filter` é só o ponto de partida.
- Portais que o despachante não alcança (desinstalado, sem destinatário ativo) ficam `FAILED` com o
  motivo no detalhe. Não há reenvio de linha na v1; o operador cria nova campanha escolhendo
  esses portais manualmente.
- A prioridade dos avisos urgentes sobre as campanhas (acima) é decisão minha.
- Idempotência por `idempotencyKey` da tela, não por conteúdo: duas campanhas diferentes com o
  mesmo texto podem ser enviadas ao mesmo portal (é uma escolha do operador, sem bloqueio).
- Mudança de funcionalidade segue o fluxo OpenSpec (proposta e tarefas); a implementação nasce
  numa branch própria a partir de `develop` atualizada (ex.: `feat/notificacoes-backoffice`).

## O que fica para quem constrói

- Nome exato dos contratos e dos arquivos, indicadores de carregamento e erros da tela, layout fino
  da tela, índices extras, e o texto de cada erro de validação.
- Decidir se o detalhe por portal pagina (a campanha tem no máximo 500).
