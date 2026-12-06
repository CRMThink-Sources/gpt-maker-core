# Design

## Context

Ver proposal.md. O módulo `backoffice` já tem `TenantsAdminController` (`admin/tenants`) com `@AdminAuth` e lista de agentes por tenant em `agentList`. O `AdminAuditInterceptor` grava auditoria genérica só em escritas (ignora GET), então leitura sensível precisa gravar explicitamente via `AuditService.record`. Dados de uso: `engine_usage` (por resposta, tokens e custo USD, `source` `channel`/`test`, só motor interno) e `credit_ledger` (com `agent_id`). Câmbio, margem e valor do crédito vêm do serviço de configurações de preço do módulo `models` (projeto 1).

## Goals / Non-Goals

**Goals:** leitura auditada da ficha e do conteúdo; uso e margem por período; tolerar agente GPTMaker sem medição.

**Non-Goals:** ações sobre o agente; texto das conversas; busca ou ranking entre tenants; migration.

## Decisions

**D1. Dois endpoints, não um.** `GET /admin/tenants/:id/agents/:agentId` (ficha + conteúdo, audita) e `GET .../usage?from&to` (uso, não audita). Separar mantém a página rápida e deixa a auditoria só onde há conteúdo de cliente. Alternativa descartada: um endpoint só, que auditaria também o acesso a números.

**D2. Auditoria explícita e que bloqueia.** O service grava `agent.view` (`entityType` `agent`, `entityId`, `tenantId`, operador, sem o conteúdo) **antes** de montar a resposta e propaga o erro se falhar. Registrar depois, ou engolir o erro, permitiria leitura sem rastro. Custo: uma escrita por abertura, aceitável.

**D3. Agente do tenant da rota.** Busca por `id` e `tenantId` juntos, excluindo removidos; qualquer outro caso é 404 sem distinguir "não existe" de "é de outro tenant" (regra do projeto).

**D4. Margem calculada no backend.** Margem diária = créditos debitados do dia (ledger do agente) × valor do crédito − custo estimado em USD × câmbio, só de `source = 'channel'`. Os parâmetros vêm do serviço de preços (exportado pelo `index.ts` de `models`; sem importar internals). O custo em BRL é derivado e devolvido já calculado, para o front não repetir a regra.

**D5. Motor sem medição.** O motor vem do `provider` do modelo (`engineOf`). Para GPTMaker o endpoint de uso responde `measured: false` sem consultar `engine_usage`. Agente interno sem respostas responde período vazio com `measured: true`.

**D6. Conteúdo sem texto integral.** Treinamentos saem com tipo, estado, nome do documento, tags e expiração; `content`, `url` com credenciais e chaves de armazenamento não saem. Intenções e funções saem por nome, descrição e estado.

**D7. Front.** Página `/admin/tenants/[id]/agents/[agentId]` com abas; a lista de agentes em `tenants/[id]/page.tsx` ganha o link. Cliente em `lib/` e tipos de `@gptmaker/contracts`. Tabela simples por dia no primeiro corte.

## Risks / Trade-offs

- Conteúdo pode ter dado pessoal do cliente → acesso só autenticado, auditoria obrigatória, sem texto das conversas.
- Falha de auditoria derruba a leitura → intencional (D2); o erro orienta tentar de novo.
- Margem depende do câmbio e do valor do crédito vigentes, não dos da época → rotular como estimativa na tela.
- `credit_ledger` e `engine_usage` podem divergir por retentativa → o `engine_usage` é único por mensagem e o débito é idempotente; divergência fica visível, não corrigida aqui.
