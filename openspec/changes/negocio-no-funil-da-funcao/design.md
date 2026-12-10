## Context

`TriggerActionExecutor.run` trata `UPSERT_DEAL` assim: se o diálogo tem negócio vinculado (`imopenlines.dialog.get`, `entity_data_2`), chama `crm.deal.update` com os campos e a etapa configurada; senão, `crm.deal.add` com funil, etapa e contato. O Bitrix não troca o funil de um negócio existente, e `STAGE_ID` de outro funil é recusado ou ignorado, então um negócio vinculado de outro funil nunca chega ao funil da função. Cada passo da intenção recebe um `ActionContext` novo, sem memória dos passos anteriores, e `TIMELINE_COMMENT` usa `primaryEntity` do vínculo do diálogo (negócio antigo).

## Goals / Non-Goals

**Goals:**
- O lead qualificado acaba num negócio do funil configurado, sem destruir o que já existia.
- O comentário de resumo cai no negócio certo.

**Non-Goals:**
- Mover o negócio antigo, fechá-lo ou apagá-lo.
- Alterar o seed, o bloco `registro` ou o validador de funções.
- Resumo da conversa gerado por IA (o resumo é o das respostas coletadas, que já existe como `{{intencao.respostas}}`).
- Tratar negócio já ganho ou perdido no funil certo (segue como hoje).

## Decisions

**D1. Conferir o funil antes de atualizar.** Com negócio vinculado, `crm.deal.get` (`select: CATEGORY_ID, CONTACT_ID, COMPANY_ID`). `CATEGORY_ID` igual ao configurado (comparação numérica; `0` é o funil geral) ⇒ `crm.deal.update` como hoje. Diferente ⇒ `crm.deal.add` no funil e etapa configurados, com `CONTACT_ID` e `COMPANY_ID` do vínculo do diálogo, ou, na falta, os do negócio antigo. Falha ao ler o negócio é erro da ação (transitório ou definitivo, como as demais chamadas), nunca atualização às cegas.

**D2. Resultado explícito.** `{ dealId, created, previousDealId? }`. `previousDealId` só quando o vínculo apontava para outro funil. O texto devolvido ao agente continua "negócio registrado".

**D3. Negócio da execução.** O runner guarda, por execução da intenção, o negócio resultante do `UPSERT_DEAL` (objeto mutável no contexto compartilhado dos passos). `TIMELINE_COMMENT` e os passos que usam a entidade do diálogo preferem esse negócio ao vínculo. Sem `UPSERT_DEAL` antes, nada muda.

**D4. Vínculo do chat com o novo negócio (a confirmar).** O Bitrix vincula o chat da Linha Aberta ao CRM pela própria sessão; criar um negócio por `crm.deal.add` não o vincula ao chat. Nesta change o negócio novo fica ligado ao contato e à empresa, e a execução usa D3 para os passos seguintes. Vincular o chat ao negócio novo depende de um método de REST que ainda não foi confirmado num portal real (tarefa 1.1): só entra se existir e for estável; se não, a próxima mensagem do mesmo diálogo continua enxergando o negócio antigo, e a regra do funil se repete, criando outro negócio. Para evitar duplicata, ver D5.

**D5. Sem duplicar negócio na mesma conversa.** Antes de criar, a execução procura um negócio aberto do mesmo contato no funil configurado criado pela mesma intenção nas últimas 24 horas e o reutiliza. Marca: o título renderizado. Se a busca falhar, cria (erro de busca não bloqueia o registro do lead).

**D6. Comentário fora do seed.** O seed e o bloco `registro` não mudam (o backoffice de funções já está avançado). O resumo na linha do tempo é um passo `TIMELINE_COMMENT` configurado na própria função, com `{{intencao.respostas}}` ou os campos coletados; D3 faz esse passo agir sobre o negócio da execução. Sem esse passo, a função continua sem comentário, como hoje.

## Risks / Trade-offs

- **Negócio duplicado:** se o vínculo do chat não puder ser trocado (D4), cada qualificação posterior no mesmo diálogo poderia criar outro negócio. Mitigação: D5. Se D5 não bastar, deixar a mudança desligada por intenção até o vínculo estar resolvido.
- **Contagem de chamadas ao Bitrix:** +1 (`crm.deal.get`) por `UPSERT_DEAL` com vínculo; aceitável, a execução já leva ~1,6 s.
- **Gatilhos:** passam a criar negócio novo em vez de atualizar o de outro funil. É o comportamento pedido para as intenções e o que o gatilho precisa, mas muda o que o cliente vê; registrar no changelog do portal.
