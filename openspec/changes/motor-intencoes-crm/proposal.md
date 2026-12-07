# Proposal

## Why

O agente de motor interno conversa e consulta a base de conhecimento (changes `motor-nucleo` e `motor-conhecimento`), mas ainda não **faz nada**: não registra nada no Bitrix24, não chama a API do cliente e não consulta o CRM. O ponto de extensão existe (`ENGINE_TOOLBOX`, hoje vazio) e as operações do usuário sobre intenções e acesso ao CRM respondem 422 `AGENT_WITHOUT_GPTMAKER`, porque só funcionam espelhando no GPTMaker. Sem esta change o motor próprio não substitui o GPTMaker em nenhum agente que dependa de ação ou de dado do CRM, e o design (D12) só considera o motor pronto para piloto com as três changes. É a terceira do projeto 2; ver `docs/superpowers/specs/2026-12-04-motor-execucao-design.md` (D5).

## What Changes

- O motor interno passa a oferecer ao modelo, como ferramentas, as **intenções ativas** do agente (`BITRIX` e `WEBHOOK`) e as **ferramentas de CRM** `consultar_cliente`, `negocios_do_cliente` e `etapas_do_funil`, e a executar os ciclos de ferramenta que o laço já suporta.
- Intenção `BITRIX`: o `IntentionRunner` é dividido; a autenticação por token da rota HTTP continua na rota (que segue servindo o GPTMaker) e a execução das ações vira um método interno reaproveitado pelo motor, mantendo `intention_execution`, deduplicação, simulação em diálogo de teste e `TRANSFER_TO_HUMAN`.
- Intenção `WEBHOOK`: o motor chama a API do cliente (método, URL, cabeçalhos decifrados, corpo com os campos coletados, modo `API` ou `INSTRUCTIONS`) com **proteção contra SSRF**, limite de tempo e de tamanho, sem registrar cabeçalho nem corpo.
- Ferramentas de CRM chamam o `CrmToolsService` direto, pelo `ToolRunner`, com o `CrmCaller` montado a partir do agente e do diálogo (sem credencial MCP e sem passar pelo GPTMaker).
- Agente de motor interno passa a poder **criar, editar e apagar intenções** e **ativar o acesso ao CRM** sem espelho no GPTMaker: o ramo local não gera credencial, intenção de sistema nem conexão MCP.
- O que o modelo recebe de volta de uma ferramenta é sempre o texto amigável que o código já produz, nunca o erro técnico; o resultado das ferramentas não é gravado no histórico (traz dado do CRM).
- As telas de intenções e de acesso ao CRM do agente interno, que hoje só recebem 422 do backend, passam a funcionar; a tela continua avisando de agenda, MCP do cliente e gatilhos.
- Modelo do OpenRouter que não aceita `tools` (o catálogo não informa isso) falha com erro claro na primeira conversa de um agente que tem ferramentas, em vez de responder sem elas em silêncio.
- Fora desta change: agenda (`horarios_livres`, `agendar_compromisso`, `agendamentos_do_cliente`), MCP do cliente, gatilhos e **publicação de função do agente** em agente interno (depende de regras de transferência do GPTMaker; segue 422).

## Capabilities

### New Capabilities

- `agent-engine-tools`: intenções e ferramentas de CRM executadas pelo motor interno: montagem das ferramentas a partir das intenções ativas, execução `BITRIX` e `WEBHOOK` (inclusive SSRF e limites), ferramentas de CRM, intenções e acesso ao CRM de agente sem espelho no GPTMaker, e falha de ferramenta devolvida como texto amigável.

### Modified Capabilities

- `internal-engine`: a resposta do agente passa a poder usar ferramentas (o laço deixa de rodar vazio) e o modelo sem suporte a ferramentas, num agente que tem ferramentas, falha com erro claro. A transparência da tela não muda: ela já não lista intenções nem CRM como indisponíveis.
- `agent-crm-tools`: o acesso ao CRM de um agente de motor interno vale sem credencial nem conexão MCP e é conferido por agente ativo, portal ativo e acesso habilitado, com a mesma taxa de 60 chamadas por minuto e o mesmo teto de 10 segundos.

## Impact

- Backend: módulos `engine` (laço de ferramentas, limites de ciclo e de tempo), `intentions` (execução separada da autenticação HTTP; CRUD local), `crm-tools` (identificação do cliente a partir do diálogo, acesso local), `triggers` (reuso da rejeição de endereços privados), `shared/http/agent-mirror.ts`; novo provedor do `ENGINE_TOOLBOX` fora do `engine` para evitar ciclo com `channel`.
- Sem migration prevista: reaproveita `agent_intention`, `intention_execution` e `agent_crm_access`.
- Frontend: telas de intenções e de acesso ao CRM do agente interno (hoje sem tratamento do 422 `AGENT_WITHOUT_GPTMAKER`); `UNSUPPORTED_ON_INTERNAL_ENGINE` não muda, porque intenções e CRM não constam dela.
- Segurança: primeira chamada de saída com URL controlada pelo cliente a partir do worker de conversa (SSRF, vazamento de cabeçalho com chave de API do cliente, resposta grande); revisão obrigatória do `auditor-multitenant` e do `revisor-codigo`.
- Dependências externas: nenhuma nova; modelos do OpenRouter com suporte a `tools`.
