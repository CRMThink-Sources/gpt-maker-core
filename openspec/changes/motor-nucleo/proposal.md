# Proposal

## Why

Toda conversa de agente passa hoje pelo GPTMaker, que guarda o histórico, monta o prompt e decide a resposta. A CRMThink quer um motor próprio, principalmente por **custo** e por **controle sobre o comportamento** do agente, usando os modelos do OpenRouter já cadastrados (change `modelos-internos-openrouter`, arquivada). Esta é a primeira de três changes do motor (`motor-nucleo`, `motor-conhecimento`, `motor-intencoes-crm`): entrega a espinha dorsal, de modo que um agente com modelo interno já converse no canal do Bitrix, sem base de conhecimento nem ferramentas ainda. Em produção o motor fica desligado até as três changes estarem prontas e existir portal piloto.

Design aprovado: `docs/superpowers/specs/2026-12-04-motor-execucao-design.md` (decisões D1 a D4, D7 a D11).

## What Changes

- Interface `ConversationEngine` com duas implementações: GPTMaker (comportamento de hoje, intocado) e Interno. Resposta neutra `EngineReply` no lugar dos tipos do GPTMaker no canal.
- O motor de um agente é definido pelo provedor do modelo dele: trocar o modelo troca o motor. Agente de motor interno não é criado no GPTMaker (`agent.gptmakerAgentId` passa a ser opcional); a troca entre motores é síncrona e atômica e o histórico não acompanha.
- A guarda "modelo interno fora do portal e não atribuível" passa a depender da chave de ambiente `INTERNAL_ENGINE_ENABLED` e do acesso do tenant ao modelo. Chave desligada preserva o comportamento atual.
- Motor interno: laço de conversa sobre o OpenRouter (`chat/completions`) com prompt montado do agente e suas configurações, histórico recente e imagem recebida. Sem ferramentas e sem base de conhecimento neste corte.
- Histórico próprio das conversas, com conteúdo cifrado, isolado por tenant e apagado após 90 dias (configurável por ambiente).
- Medição de tokens e custo estimado por resposta; o débito do cliente continua sendo o custo fixo por resposta do modelo. Limites de proteção por agente e por tenant.
- Conversa de teste do agente passa a usar o motor do agente.
- Portal e backoffice: avisos do que muda na troca de motor e do que o motor interno ainda não cobre (MCP do cliente, agenda, gatilhos, vídeo, áudio, lembrete, agrupamento de mensagens); motor do agente visível no backoffice.
- **Fora de escopo:** base de conhecimento (change `motor-conhecimento`), intenções e ferramentas de CRM (change `motor-intencoes-crm`), cobrança por token, chave de OpenRouter por cliente, serviço de motor separado.

## Capabilities

### New Capabilities
- `internal-engine`: seleção do motor pelo modelo do agente, resposta do agente pelo motor interno (prompt, histórico, imagem), histórico cifrado com retenção, medição de uso com débito fixo, limites de custo, falhas sem débito e rollout por chave de ambiente.

### Modified Capabilities
- `openrouter-models`: o requisito "Impedir uso de modelo interno por agentes antes do motor" passa a valer só com o motor desligado; com o motor ligado, modelo interno é atribuível a agente e listado ao tenant com acesso, nunca é padrão nem substituto.
- `agent-test-chat`: a conversa de teste responde pelo motor do agente (GPTMaker ou interno); falha de qualquer motor gera o mesmo erro recuperável, sem débito.

## Impact

- Backend: novo módulo `engine` (interface, `GptMakerEngine`, `InternalEngine`, montagem de prompt, histórico, limites); `modules/channel` (`ConversationService`, `ReplyPublisher`, `reply-format`, gate com `engine` no `ForwardTarget`); `modules/agents` (criação, edição, troca de modelo, `gptmakerAgentId` opcional e serviços que o usam); `modules/models` (guarda por ambiente); `modules/agent-test`; `modules/billing` (evento de uso com tokens, sem mudar o débito); `modules/backoffice` (motor do agente); cliente de `chat/completions` ao lado do `OpenRouterClient`, com cockatiel; jobs de retenção.
- Banco: tabelas `conversation_message` e `engine_usage`, `agent.gptmaker_agent_id` anulável; migration nova.
- Env: `INTERNAL_ENGINE_ENABLED`, `OPENROUTER_API_KEY` (novo segredo, nunca em log), retenção e limites de proteção.
- Contracts: tipos de resposta do agente com o motor; Frontend: avisos nas telas do agente (`/app`) e motor visível em `/admin`.
- Dependência externa nova: `POST https://openrouter.ai/api/v1/chat/completions` (com chave).
- Sem mudança no débito, no ledger nem nos agentes GPTMaker existentes.
