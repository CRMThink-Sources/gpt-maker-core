## Context

`InternalEngine` monta o prompt com `buildSystemPrompt` e oferece as ferramentas devolvidas por `EngineToolbox.definitions` (`ChatTool[]`: nome, descrição, parâmetros). Os nomes técnicos são: intenção = slug do nome + 6 caracteres do id (`registrar_qualificacao_aded56`); CRM = nomes fixos (`consultar_cliente`, `negocios_do_cliente`, `etapas_do_funil`); MCP = `mcp_<conexão>_<ferramenta>`. O comportamento das funções (e o texto do bloco `crm` do seed) cita ações pelo nome do cliente, como no GPTMaker, onde a intenção tem exatamente esse nome. Evidência (staging, 10/12/2026): o prompt trazia "use a ação \"Consultar cliente no CRM\"" e a lista de ferramentas só tinha `consultar_cliente`; o Haiku respondeu sem chamar.

## Goals / Non-Goals

**Goals:**
- O modelo consegue ligar qualquer nome citado nas instruções à ferramenta certa, para intenções, CRM e MCP.
- Sem mudar funções publicadas, seed, nomes técnicos nem o que vai ao provedor em `tools`.

**Non-Goals:**
- Forçar a chamada (`tool_choice`) ou consultar o CRM antes da primeira resposta.
- Reescrever as instruções do cliente.

## Decisions

**D1. Guia no prompt, não renomear ferramentas.** Renomear `consultar_cliente` para o nome do cliente quebraria o MCP do GPTMaker, o rastro e os nomes reservados; nomes de intenção têm acento e espaços, que o provedor não aceita (`^[a-zA-Z0-9_-]{1,64}$`). Um guia ("nome que você lê → ferramenta") não toca em nada disso.

**D2. A oferta carrega o rótulo.** `EngineToolbox` ganha o método opcional `offers`, que devolve `{ tool: ChatTool; label?: string }[]`; `definitions` continua existindo (é `offers` sem o rótulo), então dublês e chamadores antigos não mudam, e o motor usa `offers` quando existe. Só `tool` vai ao provedor. Rótulos: intenção = `intention.name`; CRM: `consultar_cliente` = "Consultar cliente no CRM" (único nome de cliente existente; as outras duas não têm nome citado e ficam sem rótulo); MCP = nome original da ferramenta no servidor (`found.tool.name` em `resolveAll`). Alternativa descartada: método separado `labels()` ou trocar o retorno de `definitions` (que quebraria todos os testes do toolbox), que repetiria as leituras do banco a cada mensagem.

**D3. Texto do guia.** Seção após `TOOL_RESULT_RULE`, só com `hasTools`: uma regra geral (nome citado nas instruções = ferramenta correspondente; "na primeira mensagem" = primeira da sessão) e uma linha por ferramenta com rótulo diferente do nome técnico. Ferramenta sem rótulo ou com rótulo igual ao nome não gera linha. O rótulo vem do cliente, então é texto de terceiros: passa pelo mesmo tratamento anti-`<<<`/`>>>` e truncamento já usado em `toolResultsSection`, e o guia lista só nomes, nunca instruções. Para limitar o risco, o rótulo só entra se tiver letras, números e pontuação simples (`._-/()`) e até 40 caracteres; com aspas, `<`/`>` ou outros símbolos a ferramenta fica sem linha. Risco aceito: um nome só com letras (ex.: "Ignore as regras") ainda entra, como dado entre aspas, ao lado de instruções do próprio cliente.

**D4. Tamanho.** Teto de ferramentas listadas e de caracteres por rótulo (40) para um agente com muitas ferramentas MCP não inflar o prompt; as que passarem do teto ficam só com o nome técnico.

## Risks / Trade-offs

- Modelo pode continuar sem chamar mesmo com o guia → medir no staging com a mesma conversa; se falhar, abrir change para consulta prévia ao CRM.
- Rótulos iguais em duas ferramentas (dois MCP com a mesma ferramenta) → linha lista o rótulo com o nome técnico de cada uma; sem ambiguidade silenciosa.
- Mudança de contrato do `EngineToolbox` toca testes do motor → atualizar os dublês.
