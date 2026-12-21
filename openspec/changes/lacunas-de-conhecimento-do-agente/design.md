# Design

## Context

Ver `proposal.md` (Por quê). O estado de hoje que molda a solução:

- O `InternalEngine` monta as ferramentas pelo `ENGINE_TOOLBOX` (`engine-tools`, `@Global()`, que o `engine` não importa por causa do ciclo com `channel`/`intentions`). A ferramenta roda **dentro** de `converse`, antes de o histórico ser salvo: nesse ponto ela não conhece o id da mensagem do agente (`saved`, depois de `history.append`) nem o `found.lookup` da busca, que está no `internal.engine.ts`.
- O rastro (`rememberTrace`) já é gravado depois de salvar a resposta, sem esperar, só quando `input.source === 'channel'`. É o molde da gravação da lacuna.
- `lookup.empty` (`ABOVE_LIMIT`, `NONE_INDEXED`, `FAILED`, `NO_TEXT`) já diz se algum trecho foi usado.
- Hoje `tools.length > 0` liga a regra de resultado de ferramenta e o guia de ferramentas no prompt; com a ferramenta de lacuna, todo agente passaria a ter ao menos uma ferramenta.
- Modelo com `supports_tools = false` (`lacksTools`) quebra se receber `tools` na requisição.
- `AdminToolCallKind` (`bitrix | api | crm | mcp | unknown`) e `ToolKind` das métricas não têm tipo para ferramenta interna.
- Criar treinamento já é `POST app/agents/:agentId/trainings` (devolve o `TrainingView` com o id), com limites do plano, etiquetas e imagem no modal.
- O job `conversation-retention` (módulo `engine`) já apaga o histórico e o rastro pelo prazo `ENGINE_HISTORY_RETENTION_DAYS`.
- A spec `agent-knowledge-gaps` já existe e trata de outra coisa (cobertura da base na revisão por IA da função). Por isso a capacidade nova é `agent-unanswered-questions` e a tabela é `unanswered_question`; o módulo se chama `knowledge-gaps` por ser a palavra da tela ("Lacunas"), sem tocar no código de `function-review`.

## Goals / Non-Goals

**Goals:**
- Registrar, por resposta de conversa real, a pergunta que o modelo declarou não saber responder, com o motivo calculado pelo sistema.
- Listar essas perguntas por agente no portal e levar o cliente a criar o treinamento sem sair da tela.
- Não mudar a resposta ao cliente, o débito de créditos nem a latência da resposta.

**Non-Goals:**
- Agrupar perguntas parecidas, ou ordenar por frequência (versão seguinte).
- Detectar lacuna sem o modelo (análise posterior com IA) ou em agentes do GPTMaker.
- Sugerir o texto do treinamento com IA.
- Tela no backoffice ou métrica agregada por tenant (só ids e contagens em log/métrica, sem texto).
- Notificar o cliente de novas lacunas.

## Decisions

**D1. Tabela `unanswered_question`, módulo `knowledge-gaps`.** Colunas: `id`, `tenant_id`, `agent_id`, `dialog_id`, `message_id` (mensagem do agente, sem FK; ver D8), `question` (cifrada com `FieldCipher`), `question_key` (chave de deduplicação), `reason` (`SEM_CONTEUDO | BUSCA_FRACA`), `state` (`PENDENTE | RESOLVIDA | IGNORADA`, padrão `PENDENTE`; os mesmos valores no banco e na API, sem camada de mapeamento e sem `CHECK`, como as colunas `text` vizinhas: o tipo TS e o zod dos contratos limitam o que se grava), `training_id` (nulo, sem FK rígida: apagar o treinamento não pode apagar nem bloquear a lacuna), `created_at`, `last_seen_at`, `resolved_at`. Índices: `(tenant_id, agent_id, state, last_seen_at desc)` para a lista e o contador; único `(tenant_id, agent_id, dialog_id, question_key)` para a deduplicação. Alternativa descartada: guardar a lacuna dentro de `engine_response_trace` — está cifrado em bloco, atrelado à retenção do rastro e não é consultável por estado.

**D2. Deduplicação por chave não reversível.** `question_key` = HMAC-SHA256 do texto normalizado (minúsculas, sem acentos nem pontuação, espaços colapsados) com chave derivada de `DATA_ENCRYPTION_KEY`, usando `createHmac` como já fazem `client-ref.ts` e `credentials.ts`. Assim o índice único não guarda texto nem hash simples de pergunta (que seria adivinhável). Gravação por `INSERT … ON CONFLICT DO UPDATE SET last_seen_at`, sem mexer no estado: pergunta repetida no mesmo diálogo só atualiza a data, e uma `RESOLVIDA` ou `IGNORADA` continua como está (spec: "Sem lacuna duplicada").

**D3. A ferramenta valida e o motor grava depois.** `registrar_lacuna` vive no `engine-tools` (`EngineToolboxService`), que valida o argumento (3 a 500 caracteres depois de aparar) e devolve confirmação curta. O `ToolRunResult` ganha o campo opcional `gap: { question }`; o `converse` acumula esses itens em `completion.gaps`. Depois de `history.append` e só com `input.source === 'channel'`, o motor chama a porta `ENGINE_GAP_RECORDER` (símbolo definido em `engine`, implementada por `knowledge-gaps`, no mesmo desenho de `ENGINE_TOOLBOX`, para o `engine` não importar `knowledge-gaps` e `knowledge-gaps` poder importar `training`/`agents` sem ciclo), sem esperar, no estilo de `rememberTrace`: erro vai para log sem o texto, sem repetir. O motivo sai de `found.lookup` e `found.sources`: `lookup.empty !== null` ou nenhuma fonte → `SEM_CONTEUDO`; fontes presentes → `BUSCA_FRACA`. Sem `lookup` (busca não rodou), vale a regra das fontes. O modelo nunca declara o motivo. Alternativa descartada: a ferramenta gravar direto — não tem `message_id` nem `lookup`, e gravar antes de a resposta existir deixaria lacuna órfã se a mensagem falhar.

**D4. A ferramenta é oferecida pelo motor, não pelas intenções.** O `EngineToolboxService.offers` acrescenta a oferta `registrar_lacuna` por último, com `ENGINE_GAP_TOOL_ENABLED` ligada e para todo agente interno cujo modelo não satisfaça `lacksTools`: o motor marca `modelLacksTools` no `EngineInput` que entrega ao toolbox. Modelo de capacidade desconhecida (`supports_tools` nulo) recebe a ferramenta; se o provedor recusar `tools` (erro `VALIDATION`) e ela for a única ferramenta, o motor refaz a chamada sem ferramentas e a conversa segue como antes de existir o registro. A constante `GAP_TOOL_NAME` mora em `engine` (o `engine-tools` já importa de `../engine`). O nome fica reservado: `reservedNames` das conexões MCP e a criação de intenção já evitam colisão de nomes; a nova constante entra nessa lista. Para o prompt, o motor calcula `hasTools` só sobre as ferramentas diferentes de `GAP_TOOL_NAME` (a regra de resultado de ferramenta e o guia nome→ferramenta continuam como hoje); `loadToolResults` e `lookupClientFirst` seguem a mesma lista filtrada.

**D5. Instrução no prompt dentro de `knowledgeSection`.** Um parágrafo acrescentado depois da instrução de `onLackKnowLedge`, só quando a ferramenta é oferecida: "Quando a informação não estiver no material nem nas instruções e você seguir a instrução acima, chame `registrar_lacuna` com a pergunta do cliente reescrita para ser entendida sozinha, **antes** de responder. Não chame para saudação, agradecimento, mensagem sem pergunta, pedido que uma ferramenta atende ou pergunta já respondida nesta conversa." O texto não cita o registro ao cliente. Teste do prompt em `internal-prompt.test.ts` cobre as duas formas (com e sem a ferramenta) e a ausência de menção ao cliente.

**D6. Rastro: novo tipo `internal`.** `TOOL_CALL_KINDS` e `ToolKind` ganham `'internal'`. É extensão de um conjunto fechado: o backoffice e as métricas aceitam o valor novo sem migração (a coluna é texto; conferir `CHECK` na tarefa). A chamada entra em `engine_tool_call` e no rastro como as outras; o argumento é a pergunta (dado de cliente), então segue o mesmo truncamento e cifra do rastro, e `engine_tool_call` continua sem argumentos.

**D7. API do portal (`KnowledgeGapsController`, `app/agents/:agentId/lacunas`, `AppAuth('manage')`).**
- `GET ?state=&q=&cursor=` → lista paginada + `pendingCount` + `recording` (`ACTIVE`, `MODEL_WITHOUT_TOOLS` ou `DISABLED` com a chave desligada) + `searchCapped`. Agente de motor GPTMaker ou de outro tenant responde 404, sem campo `supported`.
- `POST :id/ignorar`, `POST :id/reabrir`.
- `POST :id/resolver { trainingId }`: confere tenant, agente e que o treinamento é `TEXT`, e marca `RESOLVED` com `training_id`.

Sempre 404 para agente de outro tenant ou de motor GPTMaker, lacuna de outro agente e treinamento alheio, removido (`deleted_at`) ou que não seja de texto. `ignorar` ou `reabrir` uma lacuna `RESOLVIDA` e `resolver` com outro treinamento uma já resolvida respondem 409. Resolver é idempotente com o mesmo `trainingId`. Busca (`q`): a pergunta está cifrada, então o serviço decifra em memória no máximo as 500 lacunas mais recentes do filtro e filtra por texto normalizado, paginando por posição; sem `q`, a paginação é por cursor no SQL. Esse teto é aceitável porque a retenção limita o volume. Alternativa descartada: criar o treinamento no mesmo endpoint — duplicaria etiquetas, imagem e limites do plano que o modal e o `POST trainings` já tratam.

**D8. Vínculo com a conversa e retenção.** `message_id` é só referência para "Ver conversa" (o diálogo é o que importa: `/app/agents/:id/chats/:dialogId`). Sem FK com `conversation_message`: o job de retenção do histórico apaga as duas coisas no mesmo prazo, mas por tabelas independentes; "Ver conversa" some quando o diálogo não existe mais (o portal confere pela lista de diálogos que já existe). Um job próprio, `KnowledgeGapsRetentionJob` (cron de hora em hora, com trava distribuída), apaga `unanswered_question` com `created_at` antes do corte de `ENGINE_HISTORY_RETENTION_DAYS`, em lotes e em qualquer estado. Não entra no `ConversationRetentionJob` do `engine`: o `engine` não importa este módulo (D3).

**D9. Frontend.** Aba em `app/app/agents/[id]/lacunas/page.tsx`, visível só com `agent.engine === 'internal'`, ao lado de Conversas (`layout.tsx`), com o contador vindo de `pendingCount`. Reaproveita `Card`, `Badge`, `buttonClass`, `EmptyState`, `Loading` e a barra de busca/filtro de `list-controls.tsx`. "Criar treinamento" abre o `AddTrainingModal` em modo "só texto" com um prop `context` (a pergunta, em destaque); ao concluir `onCreated(training)`, a página chama `resolver` e recarrega. Cliente de API em `lib/agent-gaps.ts` e textos nos três idiomas do app. Tipos e schemas em `packages/contracts/src/agent-gaps.ts`.

## Risks / Trade-offs

- [O modelo esquece de chamar a ferramenta (lacuna perdida)] → instrução no prompt antes da resposta, teste do prompt, e o rastro mostra a chamada; é possível medir a taxa comparando respostas com `onLackKnowLedge` aplicado a mão depois da entrega.
- [O modelo chama demais (lista poluída)] → lista de "não chamar" no prompt, `Ignorar` barato e filtro por motivo; o selo `BUSCA_FRACA` ajuda a separar as chamadas duvidosas.
- [Perda silenciosa se a gravação falhar] → aceito: a resposta ao cliente vale mais; o log técnico conta a falha e a contagem vai para a métrica `unanswered_question_write_failures_total` sem texto.
- [Busca em memória com teto de 500] → aceito; o contador e o filtro por estado vêm do SQL, só a busca por texto tem o teto, e a tela avisa quando há mais que o teto.
- [Modelo sem suporte a ferramentas] → a ferramenta não é oferecida e a aba mostra o aviso; não há fallback sem modelo nesta versão.
- [Mais uma ferramenta em toda requisição (custo de tokens do esquema)] → o esquema tem um argumento só; o custo por resposta é de dezenas de tokens e não muda o débito, que é fixo.
- [Lacuna de resposta que acabou transferida ao humano] → entra como as demais; o cliente decide ignorar ou treinar.

## Migration Plan

1. Migration `db:generate` com a tabela nova (sem alterar migrations existentes); conferir `CHECK` de `kind` em `engine_tool_call` e `engine_response_trace.tools` antes de aceitar `internal`.
2. Deploy do backend com a ferramenta atrás de `ENGINE_GAP_TOOL_ENABLED` (padrão `false` no código, `true` no staging; produção depois de observar o staging): com a chave desligada, a ferramenta não é oferecida e o prompt não muda. A aba aparece sempre no motor interno e mostra o estado vazio.
3. Staging: conversar com agente de teste, conferir a taxa de chamadas e falsos positivos antes de ligar na produção.
4. Rollback: desligar a chave; nada mais a desfazer (a tabela pode ficar vazia ou com dados já retidos).

## Open Questions

- Texto exato do estado vazio e da dica "como o registro funciona" na aba (copy), a definir com o time de produto na implementação.
- Prazo de retenção específico para lacunas `RESOLVIDA`/`IGNORADA` mais curto que o do histórico: fica igual por ora.
