# Proposal

## Why

Quando o agente de motor interno responde que não tem a informação, o cliente do portal não tem como saber. O rastro de cada resposta guarda o resultado da busca na base (`knowledge_lookup`), mas a busca vazia não prova que o agente não soube responder (as instruções ou uma ferramenta podem ter coberto), e a busca com trechos não prova que ele soube (os trechos podem ser irrelevantes e o modelo ainda assim admitir que não sabe). Também não existe lista consultável: só abrindo resposta por resposta. Sem ela o cliente não consegue ver o que falta na base de conhecimento do agente nem agir.

## What Changes

- O motor interno passa a oferecer ao modelo a ferramenta `registrar_lacuna(pergunta)`, que o modelo chama ao seguir a instrução de falta de conhecimento (`onLackKnowLedge`), escrevendo a pergunta do cliente de forma autônoma. A ferramenta grava uma **lacuna**: agente, conversa, mensagem, pergunta (cifrada), motivo vindo do `knowledge_lookup` (`SEM_CONTEUDO` ou `BUSCA_FRACA`) e estado (`PENDENTE`, `RESOLVIDA`, `IGNORADA`).
- O prompt de sistema passa a orientar o modelo a chamar a ferramenta quando não souber responder pela base nem pelas instruções, e a não chamá-la para saudações, agradecimentos ou perguntas já respondidas.
- Nova aba **Lacunas** no agente (só motor interno, como Conversas) com lista em cartão no mesmo estilo de Conversas e Treinamentos: busca, filtro por estado, "Ver conversa", "Ignorar" e "Criar treinamento", que abre o modal de texto já com a pergunta. Ao salvar o treinamento, a lacuna vira `RESOLVIDA` e fica ligada a ele.
- API do portal `app/agents/:agentId/lacunas` (permissão de gestão): listar, ignorar, reabrir e resolver a lacuna ligando-a a um treinamento. O treinamento em si é criado pelo `POST trainings` atual, que o modal já usa, com os mesmos limites do plano.
- Chave de ambiente `ENGINE_GAP_TOOL_ENABLED` (padrão `false` no código, ligada no staging e na produção só depois de observar a taxa de chamadas), no mesmo molde de `HANDOFF_NOTE_ENABLED`.
- A mesma pergunta na mesma conversa não gera lacuna duplicada; perguntas parecidas de conversas diferentes **não** são agrupadas nesta versão.
- Retenção igual à do histórico (`ENGINE_HISTORY_RETENTION_DAYS`, mesmo job). A ferramenta não gera débito de créditos. O chat de teste não grava lacuna. Agentes de motor GPTMaker não têm a aba nem a ferramenta.

## Capabilities

### New Capabilities

- `agent-unanswered-questions`: registro das perguntas que o agente de motor interno não soube responder (gravação pela ferramenta, motivo, estados, isolamento por tenant, cifra, retenção) e a aba Lacunas do portal (lista, busca, filtro, ignorar, ver conversa, criar treinamento a partir da lacuna). O nome evita colidir com `agent-knowledge-gaps`, que trata da cobertura da base na revisão por IA da função.

### Modified Capabilities

- `agent-engine-tools`: o motor interno passa a oferecer a ferramenta interna `registrar_lacuna` a todo agente de conversa real, com a instrução no prompt de quando chamá-la e quando não; a chamada não tem débito, não entra no limite de ferramentas das intenções, e no chat de teste responde sem gravar.

## Impact

- **Contratos** (`packages/contracts`): schemas e tipos da lacuna (`AgentGapView`, estados, motivos, listagem, corpo de "criar treinamento").
- **Banco**: nova tabela `knowledge_gap` (migration nova via `db:generate`); pergunta cifrada com `FieldCipher`; sempre filtrada por `tenantId`. A limpeza entra no job `conversation-retention`.
- **Backend**: novo módulo `knowledge-gaps` (repository, service, controller `app/agents/:agentId/lacunas`); ferramenta `registrar_lacuna` no `engine-tools` e seção no prompt (`internal-prompt.ts`); ligação com `training` (criação de treinamento TEXT e vínculo) e `chats` (link da conversa), sempre pelos `index.ts`.
- **Frontend**: aba Lacunas em `app/app/agents/[id]/lacunas`, tradução pt-BR/en/es, reaproveitando o modal de adicionar treinamento com a pergunta preenchida.
- **Operação**: sem chave nova; o texto da pergunta é dado de cliente final, então fica cifrado, fora de log e de métrica.
- **Risco**: o modelo pode esquecer a ferramenta ou chamá-la sem necessidade; mitigado por teste do prompt e medido pelos rastros.
