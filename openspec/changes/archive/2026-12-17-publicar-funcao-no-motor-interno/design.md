# Design

## Context

- `FunctionPublisher.runLocked` abre com `requireGptmakerId(agentRows.getById(...))` (`function-publisher.ts:87`). Para agente sem `gptmakerAgentId` isso lança `AGENT_WITHOUT_GPTMAKER`, a publicação vai a `FAILED` e nada da função além do perfil (aplicado na criação) chega ao agente.
- As etapas seguintes já passam por serviços que decidem o ramo sozinhos: `TrainingService.create/updateText/remove` (`isInternal` → local, indexação pela fila `knowledge.index`), `IntentionService.create/update/remove` (sem espelho → `createLocal`/`updateLocal`/`removeLocal`) e `CrmAccessService.ensureEnabled` (ramo local). O publicador só usa `owner.gptmakerAgentId` em `applyTransfers`.
- Fica preso ao GPTMaker: `applyTransfers` (regras de transferência do GPTMaker), `transferTargets` (exige `gptmakerAgentId` do **destino**, e roda já no pedido de criação e de publicação) e a limpeza de mídia do modo avançado via `trainings.remove` (site e vídeo não existem no motor interno).
- `agent_managed_resource` liga cada item gerado (chave + hash) ao id local do treinamento, da intenção ou da regra. Esse vínculo é local e independe do GPTMaker, então a idempotência (hash igual → pula) e a remoção por chave valem para o agente interno sem mudança de schema.

## Goals / Non-Goals

**Goals:**
- Publicar a função em agente interno com treinamentos, intenções e acesso ao CRM, de forma idempotente e retomável.
- Não falhar por conteúdo que o motor interno não cobre; ignorar e informar.
- Manter o caminho do agente do GPTMaker idêntico.

**Non-Goals:**
- Transferência entre agentes no motor interno (handoff entre agentes).
- Treinamentos de site e vídeo no motor interno.
- Trocar o motor de um agente que já tem função publicada.
- Mudança de schema ou de migrations.

## Decisions

**D1. A barreira sai do início; o espelho passa a ser exigido só onde é usado.**
`runLocked` busca o agente com `getById` (sem `requireGptmakerId`) e decide o motor pelo provedor do modelo (`engineOf`, o mesmo critério do `TrainingService.isInternal`), não pela ausência do espelho: um agente que trocou para o modelo interno mantém o espelho e também é interno. `requireGptmakerId` fica dentro de `applyTransfers`, que só roda para agente do GPTMaker. Alternativa descartada: ramificar o publicador em duas classes; as etapas de treinamento e intenção são idênticas e os serviços já ramificam.

**D2. Transferência no agente interno é ignorada com aviso, não falha.**
`applyTransfers` não roda para agente interno. Regras de transferência que já existam no estado publicado (de um agente que era do GPTMaker) não são tocadas. `transferTargets` deixa de exigir o espelho do destino quando o agente de origem é interno (o destino precisa continuar sendo do mesmo portal, ativo e diferente do próprio agente; só o `requireGptmakerId` sai). A validação de destino continua para dar o erro de campo na hora. Alternativa descartada: bloquear a criação quando a função tem transferência; o cliente não consegue tirar o campo de uma função fixa e ficaria sem agente.

**D3. Mídia do modo avançado: nada a remover, nada a criar.**
O bloco "fora do modo avançado, site e vídeo saem" só roda para agente do GPTMaker. No interno, o modo avançado continua aceitando a função, mas itens de site e vídeo entram na lista de ignorados. Isso casa com o requisito de transparência já existente (site e vídeo não são tratados).

**D4. Os itens ignorados são dados, não texto de erro.**
A prévia ganha `unsupported: Array<{ kind: 'TRANSFER'; key: string }>`, calculado a partir do `CompiledAgent` e do motor do agente. A view da configuração (`AgentFunctionConfigView`) ganha o mesmo campo, calculado das respostas publicadas, para o aviso continuar na tela depois da publicação (o resultado imediato de `publish` é só `NOTHING`/`PENDING`). Tipos em `packages/contracts/src/agent-functions-app.ts`; o frontend (`function-preview.tsx` e a tela da função) mostra o aviso. Site e vídeo do modo avançado já aparecem pela lista `unsupported` do agente (`video_training`, `website_training`) e pela recusa do `TrainingService`, então não entram nesse campo. Alternativa descartada: gravar só em `publicationError`; esse campo representa falha e deixaria o agente marcado como com problema.

**D5. Estado publicado reflete só o que foi aplicado.**
`publishedStateOf(compiled)` guarda também as transferências. No agente interno elas ficam fora do estado publicado, para o plano não considerar que existem e para uma troca futura de motor não deixar hash obsoleto. O hash de comparação ignora os itens não suportados, de modo que "nada mudou" continue verdadeiro quando só eles mudam.

**D6. O `TrainingService` aceita treinamento gerado pela função no ramo interno.**
Hoje `assertInternalTextOnly` recusa `access.managed` e `createInternal` não grava `managed`; o contrato marca `knowledge_by_function` como não coberto. Esta change reverte isso: o ramo interno grava `managed: access.managed === true`, mantém a recusa de tags e expiração em item gerado (mesma regra do GPTMaker) e continua recusando só o que não é texto. `knowledge_by_function` sai de `UNSUPPORTED_ON_INTERNAL_ENGINE` e entra `function_transfer`.

**D7. Troca de motor continua como está.**
Agente que muda de GPTMaker para interno (ou o inverso) segue o fluxo de troca já existente; esta change não adiciona migração de recursos gerenciados entre motores. Fica como risco registrado.

## Risks / Trade-offs

- **Cliente espera a transferência e o agente interno não transfere.** Mitigação: aviso na prévia, no resultado e na tela da função (D4) e linha nova no requisito de transparência.
- **Intenção `WEBHOOK`/`BITRIX` gerada pela função no motor interno depende de `ENGINE_TOOLBOX`.** O publicador só cria a intenção; a ferramenta só aparece se `INTERNAL_ENGINE_ENABLED` e a liberação do portal valem, o que já é regra do modelo interno.
- **`MANAGED` e limites de treinamento.** `assertTrainingRoom` conta treinamentos do plano; precisa contar os locais do agente interno do mesmo jeito. Conferir na implementação.
- **Agente interno que volta ao GPTMaker com função publicada.** Itens locais viram itens sem espelho; risco aceito aqui e tratado pelo fluxo de troca de motor (D6).
- **Agentes já em `FAILED` em homologação.** A config fica `FAILED` com `publicationError`. `retry` repete o mesmo alvo e passa a funcionar sem passo manual.
- **Agente que trocou para o modelo interno e mantém o espelho (revisão de código).** O publicador e o `TrainingService` decidem o motor pelo modelo, mas `IntentionService` e `CrmAccessService` decidem pelo espelho (`hasGptmakerId`). Nesse agente, as intenções da função continuam sendo criadas também no GPTMaker (o registro local existe e o motor interno as usa do mesmo jeito), e uma falha do GPTMaker pode derrubar a publicação. É o comportamento que as intenções manuais já têm hoje; alinhar os dois serviços ao critério do modelo fica para uma change própria, por tocar `intentions` e `crm-tools`. O caminho coberto por esta change é o do agente criado já como interno (sem espelho).
- **Regras de transferência antigas ao trocar de motor.** Os recursos `TRANSFER_RULE` e as regras no GPTMaker permanecem quando o agente passa a interno, e o estado publicado deixa de listá-las. Ao voltar ao GPTMaker, uma regra removida lá nesse intervalo pode não ser recriada se o hash não mudar. Risco restrito a quem troca de motor; tratar junto do fluxo de troca de motor (D7).
- **Treinamentos gerados criados localmente ao voltar ao GPTMaker.** O publicador os pula enquanto o hash não muda; dependem do reenvio que a troca de motor já faz. Confirmar que esse reenvio cobre os itens `managed` ao tratar a troca de motor (D7).
