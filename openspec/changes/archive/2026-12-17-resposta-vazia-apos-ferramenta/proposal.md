## Why

No staging (10/12/2026, Claude Haiku 4.5), uma conversa qualificada chamou `registrar_qualificacao` com sucesso e, em seguida, o modelo devolveu uma resposta vazia (2 tokens, `finishReason: stop`) duas vezes. O motor lançou erro permanente, a mensagem foi para a DLQ e o diálogo foi transferido ao operador pelo tratamento de falha de entrega. Resultado: a ação já tinha sido executada, o cliente não recebeu nenhuma mensagem e a transferência pareceu "do nada". A segunda tentativa de hoje repete a mesma chamada, sem nada que ajude o modelo a escrever depois da ferramenta, e por isso falha do mesmo jeito.

## What Changes

- Quando o modelo responde vazio **depois de ferramentas que já rodaram com sucesso**, a nova tentativa passa a incluir um empurrão ao modelo: as ferramentas já foram executadas e ele deve responder ao cliente agora, em texto, com base nos resultados.
- Se ainda vier vazio nesse caso, o motor entrega uma resposta neutra curta ao cliente em vez de falhar: a ação já foi feita, e transferir por falha não resolve nada.
- Sem ferramenta executada, o comportamento atual não muda (uma nova tentativa com mais espaço e raciocínio curto; depois erro, DLQ e atendente).
- O caso fica registrado em log e no rastro da resposta, para o operador saber que a resposta veio do plano B.
- Fora do escopo: consulta prévia do CRM, guia de ferramentas e qualquer mudança em função ou seed.

## Capabilities

### New Capabilities
<!-- nenhuma -->

### Modified Capabilities
- `internal-engine`: novo requisito de resposta vazia depois de ferramenta executada (empurrão e resposta neutra), sem mudar o tratamento de falha sem ferramenta.

## Impact

- `backend/src/modules/engine/internal.engine.ts` (laço de `converse`), possivelmente um helper puro para a decisão da nova tentativa.
- Testes: unitário do helper e de integração do `InternalEngine` (`test/integration/internal-engine.test.ts`, que exige Docker).
- Sem migration, sem frontend, sem mudança de contrato; o débito segue o fluxo normal da resposta (a resposta neutra conta como resposta do agente).
