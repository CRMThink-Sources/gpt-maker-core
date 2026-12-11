## Why

No staging (10/12/2026) a intenção "Registrar qualificação" do SDR atualizou o negócio 39806, que já estava vinculado à conversa, em vez de registrar o lead no funil configurado na função. Hoje `UPSERT_DEAL` atualiza qualquer negócio vinculado ao diálogo, mesmo de outro funil, e só sobrescreve título e comentário (o Bitrix não muda o funil de um negócio existente, então a etapa configurada nem se aplica). O resultado é lead qualificado fora do funil de vendas e sem nenhum registro na linha do tempo do negócio que explique a qualificação ao consultor que assume.

## What Changes

- **Negócio no funil da função:** `UPSERT_DEAL` passa a conferir o funil do negócio vinculado ao diálogo (`crm.deal.get`, `CATEGORY_ID`). Se for o funil configurado, atualiza como hoje. Se for outro funil, **cria um negócio novo** no funil e na etapa configurados (com o contato e a empresa do vínculo), sem alterar o negócio antigo. Sem negócio vinculado, cria como hoje.
- **Negócio da execução:** o negócio que o `UPSERT_DEAL` atualizou ou criou vira o alvo dos passos seguintes da mesma execução (`TIMELINE_COMMENT`, `CREATE_TASK` com vínculo, `START_BIZPROC`), em vez do negócio antigo ligado ao diálogo.
- **Comentário do resumo (sem mudar o seed):** nenhum seed de função muda. O comentário com o resumo continua sendo um passo `TIMELINE_COMMENT` que o cliente (ou o time) configura na função pelo backoffice, depois do `UPSERT_DEAL`; esta change garante que ele caia no negócio certo, inclusive no negócio novo.
- O resultado da ação passa a informar o negócio anterior quando um novo foi criado (`previousDealId`), para o registro de execução mostrar o que aconteceu.

## Capabilities

### New Capabilities
- `intention-deal-pipeline`: regra de qual negócio uma intenção atualiza ou cria conforme o funil configurado, e o comentário de resumo na linha do tempo.

### Modified Capabilities
<!-- as regras de UPSERT_DEAL dos gatilhos e das intenções ainda estão em changes anteriores, sem spec viva; esta change declara o comportamento novo na capability própria -->

## Impact

- Backend: `triggers/actions/action-executor.ts` (conferência do funil, criação, negócio da execução), `intentions/intention-runner.ts` (estado compartilhado por execução) e `docs/bitrix-observado.md`. O seed de funções não muda.
- Gatilhos (`triggers`) usam o mesmo executor: o comportamento de funil também vale para eles, que hoje têm a mesma limitação.
- Sem migration e sem mudança de contrato.
- A regra do funil vale para todas as funções e gatilhos assim que o backend subir. O passo de comentário não é gerado por esta change: quem quiser o resumo na linha do tempo o adiciona à função no backoffice e republica.
