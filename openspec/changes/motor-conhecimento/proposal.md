# Proposal

## Why

O agente de motor interno responde sem base de conhecimento: os treinamentos dele nem podem ser criados (hoje a operação responde 422, porque só existe no GPTMaker) e `onLackKnowLedge` fica guardado sem efeito. Sem isso o motor próprio não substitui o GPTMaker em nenhum agente que dependa de treinamento. É a segunda das três changes do projeto 2 (`motor-nucleo` entregue; `motor-intencoes-crm` depois); ver `docs/superpowers/specs/2026-12-05-motor-conhecimento-design.md`.

## What Changes

- Agente de motor interno aceita, edita, expira e apaga treinamentos de **texto** (com imagem associada, tags e expiração) sem chamar o GPTMaker.
- Cada texto é indexado como vetor no próprio PostgreSQL (extensão pgvector), de forma assíncrona; o `status` do treinamento reflete o andamento (`PROCESSING`, `DONE`, `FAILED`).
- A cada mensagem, o motor interno busca os trechos mais próximos da pergunta do cliente, só do próprio agente e ainda válidos, e os entrega ao modelo como material de apoio.
- `onLackKnowLedge` passa a ter efeito quando nenhum trecho é relevante.
- Ao trocar o modelo de um agente do GPTMaker para um interno, os textos que ele já tem são indexados; treinamentos de site, vídeo e documento ficam sem efeito no motor interno e a tela avisa.
- O custo de embedding (tokens e USD) é medido em `engine_usage`; o débito de créditos não muda.
- **Infra:** o PostgreSQL de dev, CI e produção passa a usar uma imagem própria (`postgres:16-alpine` com pgvector compilado), sobre o mesmo volume.
- Fora desta change: site (change própria depois), vídeo, documento (o produto não aceita mais envio), envio da imagem do treinamento ao cliente final.

## Capabilities

### New Capabilities

- `agent-knowledge-base`: treinamentos de texto de agente de motor interno, indexação, busca por similaridade filtrada por tenant/agente/validade, entrega ao modelo como material de apoio e comportamento sem conhecimento.

### Modified Capabilities

- `internal-engine`: `onLackKnowLedge` deixa de ser só guardado; a transparência da tela passa a listar site, vídeo e imagem do treinamento como não tratados no motor interno; a troca de modelo para interno indexa os textos existentes.

## Impact

- Backend: módulos `training` (ramo local para agente interno, consumer de indexação, job de expiração), `engine` (recuperação no prompt, `onLackKnowLedge`, medição), `models` (cliente de embeddings via OpenRouter); nova tabela `training_chunk` (migration com `CREATE EXTENSION vector`); fila e DLQ novas em `topology.ts`.
- Infra e testes: `infra/postgres/Dockerfile`, compose de dev e produção, CI; cerca de 80 testes de integração fixam `postgres:16-alpine` e passam a usar um helper único.
- Frontend: tela do agente interno libera treinamento de texto e mostra o estado da indexação e os avisos; visão do agente no backoffice mostra o estado de indexação.
- Dependências externas: endpoint de embeddings do OpenRouter (mesma `OPENROUTER_API_KEY`); sem biblioteca nova de extração de texto.
