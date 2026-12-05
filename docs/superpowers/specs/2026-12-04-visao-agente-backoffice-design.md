# Visão do agente no backoffice — design

Projeto 3 de 3 (1: modelos internos via OpenRouter, entregue; 2: motor de execução, em andamento; 3: este). Tamanho: uma change do OpenSpec (`visao-agente-backoffice`), sem migration.

## Intenção

Hoje o backoffice só mostra, no detalhe do tenant, uma lista rasa de agentes (status, motor, link para o GPTMaker). O operador não consegue ver como o agente de um cliente está preenchido, e agente de motor interno (`gptmakerAgentId = null`) nem tem tela no GPTMaker. O foco é **custo e margem** do motor próprio, com o preenchimento do agente como apoio para entender por que um agente gasta o que gasta.

## Objetivos

- Página de leitura do agente de um tenant, com três abas: Configuração, Conteúdo treinado, Uso e custo.
- Cada abertura do conteúdo do agente fica registrada na auditoria do backoffice.
- Funcionar para agente GPTMaker e interno; onde não há medição (GPTMaker), dizer isso em vez de mostrar zeros.

## Não objetivos

- Qualquer ação sobre o agente (editar, pausar, transferir): corte futuro, e pausar por custo é o primeiro candidato.
- Texto das conversas (`conversation_message`): cifrado e sensível; abrir para o suporte depende da decisão de LGPD pendente.
- Tela global de agentes com busca e ranking entre tenants: possível change seguinte, reaproveitando as abas.
- Visão do cliente (`/app/agents` já existe).

## Anti-objetivo

Virar um canal de vazamento: o operador ler conteúdo de cliente sem rastro. Por isso a auditoria não é opcional.

## Aprovado na conversa

- Somente leitura.
- Página própria `/admin/tenants/[id]/agents/[agentId]`, aberta pela lista de agentes do tenant (opção A; a gaveta na página do tenant e a tela global foram descartadas: a página do tenant já é pesada e a global dobra o trabalho).
- Registrar cada abertura na auditoria.

## Desenho

**Backend** (módulo `backoffice`, só por `index.ts` dos demais módulos):

- `GET /admin/tenants/:id/agents/:agentId` — ficha + conteúdo treinado. Nome, tipo, motor, modelo; comportamento, perfil (cargo, site, descrição), horário e mensagem fora do horário, settings, status e motivo de inatividade; treinamentos (tipo, status, tags, expiração, sem o texto integral dos documentos), intenções e funções. Agente de outro tenant ou inexistente responde 404 (regra do projeto).
- `GET /admin/tenants/:id/agents/:agentId/usage?from&to` — série por dia a partir de `engine_usage` (respostas, tokens de entrada/saída, custo estimado em USD e BRL) e créditos debitados no mesmo período, com a margem (valor dos créditos menos custo estimado) usando câmbio, margem e valor do crédito já cadastrados no projeto 1. Separar `source` `channel` e `test`. Agente GPTMaker devolve `measured: false`.
- Tipos e schemas zod em `@gptmaker/contracts` (`admin.ts`), com rebuild.
- Consulta para qualquer operador autenticado (`@AdminAuth`), como as demais telas de leitura.

**Auditoria** (minha escolha de detalhe): o interceptor genérico ignora GET, então o endpoint da ficha grava explicitamente via `AuditService.record` com ação `agent.view`, `entityType` `agent`, `entityId`, `tenantId` e o operador, sem copiar o conteúdo. Falha ao gravar a auditoria **bloqueia a resposta** (sem rastro, sem conteúdo). O endpoint de uso não traz conteúdo de cliente, então não audita. A tela de Auditoria passa a exibir a ação com rótulo legível.

**Frontend** (`/admin`): página nova com as abas; lista de agentes do tenant ganha o link. Textos nos 3 idiomas já usados no admin se o admin for i18n; senão, em português como as telas vizinhas. Testes de comportamento: abas, estado "sem medição", erro 404.

## Deixado ao implementador

Colunas exatas de treinamentos, intenções e funções a expor; formato dos gráficos (tabela simples basta no primeiro corte); onde fica o câmbio e o valor do crédito no código; se o rótulo da ação de auditoria precisa de i18n.

## Riscos

- Comportamento e treinamentos podem conter dado pessoal do cliente: por isso auditoria e fim da visão do texto das conversas.
- `engine_usage` cobre só motor interno; a margem do GPTMaker continua vindo do relatório de parceiro existente.
