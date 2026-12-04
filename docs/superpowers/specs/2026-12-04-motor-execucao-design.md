# Motor de execução próprio (substituto do GPTMaker) — design

Projeto 2 de 3 (1: modelos internos via OpenRouter, entregue; 3: visão do agente preenchido no backoffice, futuro). Este documento é o desenho do **primeiro corte** do motor e do caminho até a paridade total.

## Intenção e por quê

Hoje toda conversa passa pelo GPTMaker: ele guarda o histórico, monta o prompt, busca na base de conhecimento, executa as ferramentas e decide a resposta. A CRMThink paga por isso numa conta partner pós-paga e tem pouco controle sobre o comportamento do agente.

O objetivo é um motor próprio que responda as conversas no lugar dele, com os modelos do OpenRouter já cadastrados (projeto 1). Os dois motivos, nas palavras do dono do produto: **custo** e **controle sobre o comportamento do agente**. A meta é que o agente configurado no portal funcione **igual** nos dois motores (paridade total), liberando o motor novo por portal até ele se consolidar. Ainda não há portal piloto definido.

## Objetivos

- Um agente cujo modelo é interno responde pelo motor próprio, no canal aberto do Bitrix, com o mesmo comportamento percebido de um agente GPTMaker.
- Primeiro corte: comportamento e configurações do agente, histórico próprio, modelo do OpenRouter, base de conhecimento com busca, intenções (webhook e Bitrix), ferramentas de CRM, medição de tokens.
- Reaproveitar o que já é nosso: gate de entrada, horário comercial, handoff, fila de débito, `IntentionRunner`, serviços de `crm-tools`, `PendingHandoffs`, cliente com resiliência (cockatiel).
- Voltar para o GPTMaker é trocar o modelo do agente: sem perda de dados, sem migração.

## Não objetivos (primeiro corte)

- Settings `enabledReminder` (follow-up proativo, exige agendador novo) e `messageGroupingTime` (agrupar mensagens, exige espera na fila): **decisão do dono do produto**, ficam de fora e a tela avisa. Todas as demais settings são obrigatórias.
- Treinamentos `VIDEO` e áudio recebido no canal: **decisão do dono do produto**, ficam para um corte seguinte. Áudio recebido é ignorado (registrado em log sem conteúdo) e `VIDEO` só funciona em agente GPTMaker; a tela avisa nos dois casos.
- MCP do cliente (`agent-mcp`), agenda (Calendário do Bitrix) e gatilhos (`triggers`, que dependem dos 8 webhooks do GPTMaker). Ficam para cortes seguintes; enquanto isso, o portal deve deixá-los indisponíveis em agente de motor interno (ver D10).
- Regras de transferência do GPTMaker (`createTransferRule`): a transferência por intenção (`TRANSFER_TO_HUMAN`) e o gate de atendimento humano já são nossos e seguem valendo.
- Cobrar o cliente por token. O débito continua sendo `creditsPerResponse`, fixo (decisão do projeto 1). Os tokens são **medidos e gravados**, não cobrados.
- Chave do OpenRouter por cliente. A CRMThink paga com uma chave única.
- Serviço de motor separado (ver Abordagens).

## Anti-objetivos (seria fracasso mesmo que "funcione")

- Um agente GPTMaker mudar de comportamento por causa deste trabalho.
- Um agente de motor interno perder uma capacidade em silêncio (ex.: gatilho que nunca dispara) sem o portal avisar.
- Dado de um tenant aparecer no contexto de outro (histórico, treinamentos, ferramentas).
- Conteúdo de conversa de cliente final em log ou em coluna sem cifra.

## Restrições

- Segue o fluxo OpenSpec: este desenho vira **três changes** (D12), cada uma com proposal, specs, design e tasks; branch própria a partir de `develop`; PR para `develop`.
- Tudo por tenant; `FieldCipher` para dado sensível; migrations só geradas (nunca editar as existentes); módulos só se importam por `index.ts`; `credit_ledger` append-only.
- Crédito fixo por resposta; a partner do GPTMaker é pós-paga (alertas só por status do workspace).
- Hoje `agent.gptmakerAgentId` é `not null` e há um único ponto de chamada de conversa (`ConversationService.ask`), mas o `GptMakerClient` é injetado direto em ~8 serviços e os tipos `GptMakerConversation*` vazam para `reply-format` e `reply-publisher`.

## Abordagens consideradas

- **A. Dentro do worker, uma interface de motor com duas implementações (escolhida).** Menos peças móveis, latência menor (ferramentas e intenções chamadas direto no código, sem HTTP/MCP no meio), reaproveita gate, débito, runners e cliente resiliente. Custo: o worker passa a carregar o laço de conversa, a memória e a busca.
- **B. Serviço de motor separado.** Isola falhas e escala por conta própria, mas pede infra nova no Droplet, contrato novo e duplica autenticação e isolamento por tenant que já funcionam. Só compensa com volume que ainda não existe.
- **C. A com biblioteca de agentes (Vercel AI SDK, LangChain).** Menos código no começo, mais dependência e menos controle fino do comportamento (o motivo do projeto). O OpenRouter fala o formato da OpenAI, então o laço próprio é pequeno. **Decisão do dono do produto: A.** Laço próprio versus biblioteca fica para o plano de cada change.

## Decisões de desenho

> "Decisão" marca o que o dono do produto decidiu. "Minha escolha" marca o que foi assumido neste desenho e pode ser revisto.

### D1. O motor é derivado do modelo do agente (minha escolha)
Não há campo `engine` no agente: o motor é o `provider` do `ai_model` do agente (`gptmaker` ou `openrouter`), já existente. Trocar o modelo troca o motor. O agente de motor interno **não** é criado no GPTMaker: `agent.gptmakerAgentId` passa a ser opcional. Trocar de GPTMaker para interno mantém o agente do GPTMaker intacto (dormente), o que torna o retorno imediato; trocar de interno para GPTMaker cria o agente lá sob demanda, se ainda não existir, e sincroniza o que a tela já tem. O gate decide por mensagem (`ForwardTarget` ganha `engine`), então mensagem em trânsito durante a troca usa o motor vigente no momento do gate.
**Detalhes da ida e volta (minha escolha):** a troca é síncrona e atômica, como a edição de modelo de hoje: se criar ou atualizar o agente no GPTMaker falhar, a troca é recusada com erro e o modelo não muda. Agente criado já como interno nasce sem `gptmakerAgentId` e só ganha um se alguém trocar para modelo GPTMaker. O agente GPTMaker dormente não custa nada (a cobrança lá é por resposta) e não recebe tráfego: o webhook de entrada é do bot do Bitrix (`agent_bot`), que é nosso. O histórico do GPTMaker não acompanha a troca: a conversa em andamento recomeça sem contexto em qualquer direção, e o aviso de troca do portal (D10) diz isso. As fontes dos treinamentos já são locais (`content`, `documentKey` no Spaces, `url`), então a reingestão não depende do GPTMaker.
*Alternativa descartada:* campo `engine` separado. Duplicaria uma informação que o modelo já carrega e permitiria combinações inválidas (modelo GPTMaker com motor interno).

### D2. Interface `ConversationEngine` e resposta neutra
Nova interface em módulo próprio (`engine`), com `reply(input): Promise<EngineReply>`. `EngineReply` = `{ message, images[], audios[], documents[], usage? }`, tipo neutro que substitui `GptMakerConversationResponse` em `reply-format`, `reply-publisher` e `conversation.service`. Duas implementações: `GptMakerEngine` (embrulha o `sendMessage` de hoje, sem mudar comportamento nem cache de resposta) e `InternalEngine`. `ConversationService.ask` escolhe pela engine do alvo. A classificação de erros permanentes (`isPermanentConversationError`) passa a cobrir também os erros do OpenRouter. A guarda `INTERNAL_ENGINE_AVAILABLE = false` de `internal-model-guard.ts` é substituída por uma chave de ambiente (`INTERNAL_ENGINE_ENABLED`) mais a regra do D1: modelo interno só é atribuível quando o motor está ligado e o tenant tem acesso (regra de acesso do projeto 1 mantida). **Rollout (minha escolha):** a chave fica **ligada só no staging** durante as três changes e **desligada em produção** até as três estarem prontas e haver portal piloto; cada change é considerada pronta quando passa nos testes e é validada no staging com a chave ligada. Enquanto desligada, nada muda para nenhum tenant.

### D3. Laço de conversa do motor interno
Entrada: mensagem do diálogo (texto e um anexo, como hoje). Montagem do prompt de sistema a partir do agente: `behavior`, `jobName/jobSite/jobDescription`, `communicationType`, `type` e as `settings` (lista abaixo), mais trechos da base de conhecimento (D6), mais a data/hora no fuso do agente. Histórico recente do diálogo (D4) cortado por orçamento de tokens do modelo (`contextLength`). Chamada a `chat/completions` do OpenRouter com as ferramentas (D5); se o modelo pedir ferramentas, executa e devolve o resultado, no máximo N iterações (padrão 5), com tempo total limitado. Qualquer falha após esgotar as retentativas do cliente resiliente segue o mesmo caminho de erro de hoje (DLQ, handoff por falha de entrega, sem débito).
**Paridade das `settings` do GPTMaker** (`prefferModel`, `timezone`, `enabledHumanTransfer`, `splitMessages`, `enabledEmoji`, `limitSubjects`, `messageGroupingTime`, `maxDailyMessages`, `knowledgeByFunction`, `onLackKnowLedge`, `signMessages`, `enabledReminder`): o plano da change 1 deve listar, uma a uma, como o motor a cumpre ou, se algum não puder ser cumprido, deixar isso explícito na tela (D10). Anexos: imagem entra como parte multimodal da mensagem (se o modelo suportar); áudio é ignorado neste corte (ver não objetivos). `enabledReminder` e `messageGroupingTime` não são cumpridos neste corte e a tela avisa (D10).

### D4. Histórico próprio
Nova tabela `conversation_message` (tenant, agente, chave do diálogo = a mesma `tenantId:dialogId` de hoje, papel, conteúdo, chamadas de ferramenta, tokens, `created_at`). Hoje só há `message_log` (sem texto, de propósito); o motor interno é a primeira vez que o app passa a guardar o texto de conversas de clientes finais. Por isso: conteúdo cifrado com `FieldCipher`, retenção com apagamento por job (prazo configurável por ambiente, padrão a confirmar pelo dono do produto), nunca em log, sempre filtrado por `tenantId`. O conteúdo das chamadas de ferramenta também é cifrado (traz dados do CRM). O contexto do teste do agente usa um diálogo de teste próprio, como hoje (`testContextId`).

### D5. Ferramentas e intenções chamadas em processo
Cada intenção ativa do agente vira uma ferramenta do modelo, com esquema gerado dos `fields` (obrigatórios no `required`) e `whenToUse` como descrição. Execução:
- **`BITRIX`:** o `IntentionRunner` é dividido: a autenticação por token da rota HTTP fica na rota (que continua servindo agentes GPTMaker) e a execução das ações vira um método interno reaproveitado pelo motor. Mantém `intention_execution`, deduplicação, simulação em diálogo de teste e `TRANSFER_TO_HUMAN`.
- **`WEBHOOK`:** o motor chama a API do cliente (hoje quem chama é o GPTMaker): método, URL, cabeçalhos decifrados, corpo com os campos coletados, modo de resposta (`API` devolve o corpo ao modelo; `INSTRUCTIONS` devolve as instruções). Exige proteção contra SSRF (bloqueio de IPs privados/loopback/metadata, redirecionamento limitado, tempo e tamanho de resposta máximos), sem logar cabeçalhos nem corpo.
- **CRM:** `consultar_cliente`, `negocios_do_cliente`, `etapas_do_funil` chamam os métodos de `CrmToolsService` direto, pelo `ToolRunner` (limite por agente, tempo, métricas), com o `CrmCaller` montado a partir do agente e do diálogo (hoje o GPTMaker preenche `{{chat_id}}`; o motor já conhece o diálogo). As ferramentas de agenda (`horarios_livres`, `agendar_compromisso`, `agendamentos_do_cliente`) ficam fora do primeiro corte.
- Falha de ferramenta devolve ao modelo o texto de erro amigável que o código já produz, nunca o erro técnico.

### D6. Base de conhecimento própria
`pgvector` no mesmo Postgres. Tabela `training_chunk` (tenant, agente, treinamento, trecho, embedding, modelo de embedding usado, tags, expiração). Pipeline de ingestão assíncrono (fila RabbitMQ, mesmo padrão de `training`): extrai o texto por tipo, divide em trechos, gera embeddings via endpoint de embeddings do OpenRouter e grava; o `status` do `training` (`PROCESSING`/`DONE`/`FAILED`) continua refletindo o andamento. Tipos: `TEXT` (direto, mantendo a imagem associada), `DOCUMENT` (extração de texto por formato), `WEBSITE` (coleta da página, sub-páginas e atualização por `trainingInterval`), `VIDEO` (fora deste corte). Expiração e tags existentes passam a filtrar a busca e o job de expiração retira os trechos. Recuperação: top-k por similaridade filtrado por tenant, agente, não expirado e (quando `knowledgeByFunction`) pela função; trechos entram no prompt. O modelo de embedding fica gravado por trecho para permitir reindexar ao trocar. Sem trecho relevante, aplica-se o comportamento de `onLackKnowLedge` (D3). **Dimensão fixa de 1536 (minha escolha)**, com índice HNSW; modelo de embedding padrão com essa dimensão, a confirmar no plano contra o endpoint de embeddings do OpenRouter; trocar de dimensão exige migration e reindexação.
**Infra:** o Postgres roda como contêiner `postgres:16-alpine` (compose de dev e de produção, volume no disco do Droplet), sem serviço gerenciado. Como a imagem oficial do pgvector é baseada em Debian (glibc) e a atual é Alpine (musl), trocar de imagem sobre o mesmo volume pode alterar a ordenação de textos e corromper índices. **Minha escolha:** imagem própria `FROM postgres:16-alpine` com o pgvector compilado, mantendo a base do volume; dev, CI (Testcontainers) e produção usam a mesma imagem; a migration cria a extensão. Validar no staging antes de produção.

### D7. Medição de uso e débito
`UsageResponseEvent` ganha `usage` opcional (`promptTokens`, `completionTokens`, custo estimado em USD pelo preço gravado do modelo, `engine`). O débito **não muda**: `creditsPerResponse` com a mesma chave idempotente `msg:<id>`. Nova tabela `engine_usage` (por resposta: tenant, agente, modelo, tokens, custo USD, chamadas de ferramenta, tokens de embedding da busca) alimenta a análise de custo e margem; a visualização no backoffice fica para o projeto 3 ou para depois. Falha do motor continua sem débito.

### D8. Segredo e limites
`OPENROUTER_API_KEY` por ambiente (novo, validada no `env.ts`, nunca em log nem em resposta). Limites de proteção do custo da CRMThink, por tenant e por agente: máximo de tokens por resposta, de iterações de ferramenta e de respostas por dia (`maxDailyMessages` já existe como setting). Estourar o limite (minha escolha): responde uma vez com mensagem fixa e neutra, depois transfere para humano se `enabledHumanTransfer` estiver ligado e, caso contrário, não responde mais naquele período; nunca derruba o worker. Os limites valem por agente e por tenant. O `engine_usage` expõe uma métrica Prometheus de margem (custo estimado em reais acima do valor dos créditos debitados) para alerta; ação sobre ela é manual.

### D8b. Privacidade com o provedor (minha escolha)
O texto das conversas passa a sair para o OpenRouter e para os provedores por trás dele. Uma única `OPENROUTER_API_KEY` por ambiente (o projeto 1 só lê o catálogo público, sem chave). Toda chamada de conversa envia a preferência de roteamento que proíbe coleta de dados pelo provedor (`provider.data_collection = deny`); modelos que não aceitem isso falham com erro claro e o operador vê no catálogo. A política de privacidade/contrato com cliente final é decisão do dono do produto (ver abaixo).

### D9. Resiliência do cliente de chat
Novo cliente de `chat/completions` e `embeddings` ao lado do `OpenRouterClient` do projeto 1, com o mesmo padrão cockatiel (timeout, retry com limite, circuit breaker) e erros tipados com `kind` (`VALIDATION`, `UNAUTHORIZED`, `RATE_LIMITED`, `UPSTREAM`, `INVALID_RESPONSE`). O erro permanente vai para a DLQ; o transitório é retentado pela fila.

### D10. Portal e backoffice
Agente de motor interno: a tela do agente desabilita (com explicação) o que o corte atual não cobre (MCP do cliente, agenda, gatilhos, enquanto durarem as lacunas). Troca de modelo entre motores mostra aviso do que muda. O seletor de modelos do portal passa a listar os internos liberados ao tenant (regra do projeto 1). O backoffice indica o motor de cada agente.

### D11. Teste do agente
`AgentTestService` usa a mesma interface de motor com o contexto de teste; intenções continuam simuladas em diálogo de teste; o uso é publicado com `source:'test'`, como hoje.

### D12. Divisão em changes e ordem
1. **`motor-nucleo`**: interface, `EngineReply`, D1 (gptmakerAgentId opcional, motor pelo modelo, guarda por ambiente), histórico (D4), laço sem ferramentas e sem base (D3), cliente de chat (D9), medição (D7), limites (D8), teste do agente (D11), avisos do portal (D10). Já entrega um agente interno que conversa.
2. **`motor-conhecimento`**: D6.
3. **`motor-intencoes-crm`**: D5.
Uma change só é considerada pronta para piloto com as três; cada uma é testável e arquivável sozinha.

## Riscos

- **Primeira vez que o app guarda texto de conversa de cliente final.** Mitigação: cifra, retenção, filtro por tenant, revisão de `auditor-multitenant`.
- **SSRF nas intenções `WEBHOOK`** (o servidor passa a chamar URLs do cliente). Mitigação em D5; revisão obrigatória.
- **Paridade "total" é uma meta, não um fato:** as `settings` e o jeito de o GPTMaker montar o prompt são caixa-preta. Mitigação: lista explícita por setting (D3) e conversas de comparação lado a lado no teste do agente.
- **Custo da CRMThink sem teto:** conta única no OpenRouter. Mitigação: limites D8 e `engine_usage` desde o primeiro dia.
- **Infra:** `pgvector` exige mudança de imagem do Postgres em dev, CI e produção; testar a migração no staging antes de produção.
- **Agente perde capacidade em silêncio** ao trocar de motor: mitigado em D10.

## Decisões do dono do produto (fechadas) e pendências

- `enabledReminder` e `messageGroupingTime` ficam fora do primeiro corte; as demais settings são obrigatórias. **Fechado.**
- `VIDEO` e áudio recebido ficam para um corte seguinte. **Fechado.**
- Retenção do texto das conversas: 90 dias, configurável por ambiente. **Fechado (provisório).**
- **Pendente (não bloqueia o plano):** política de privacidade e aviso ao cliente final sobre o envio do texto ao OpenRouter e provedores (LGPD).

## O que fica para quem for construir

Laço próprio versus biblioteca; tamanho de trecho e `k` da busca; formato exato do prompt de sistema; tabela de paridade das `settings`; política de extração por tipo de documento; nomes das tabelas e colunas; limites numéricos de D8.
