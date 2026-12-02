# Proposal

## Why

Um cliente teve o atendente "alucinando" (misturando informações) e a causa era treinamento mal feito: um único atendente com uma base enorme, de assuntos diferentes. O produto hoje não ensina a alternativa, que é um **time de atendentes** (um principal que faz a triagem e secundários especializados, ligados por regras de transferência). Já existe um guia pronto em formato de página (artefato "Time de Atendentes de IA", com exemplo de uma agência de viagens), e falta colocá-lo onde o cliente o encontre na hora em que precisa e onde quem tem curiosidade também chegue. O artefato foi escrito sobre as telas nativas do GPTMaker; o guia do app precisa ensinar o fluxo real do GPTThink (função Recepção, aba Função, faixa Canal de atendimento), não o do artefato.

## What Changes

- Nova página de guia **Time de Atendentes de IA** no app, em `/app/guia/time-de-atendentes`: por que um atendente só se perde, Recepção × atendentes de área, passo a passo no fluxo real do app, modelos de treinamento para copiar (com contador de caracteres), conversa de exemplo, FAQ e mapa animado do roteamento. O exemplo é a agência de viagens com três áreas: Vendas, Suporte e Financeiro.
- Mesma página pública na LP, sem sessão: `/lp/guia-time-de-atendentes` (pt-BR), `/lp/guia-time-de-atendentes/en` e `/lp/guia-time-de-atendentes/es`, com chamada para instalar no fim e link a partir da LP atual.
- O conteúdo do guia vive em um único componente compartilhado entre as duas rotas, traduzido em `pt-BR`, `en` e `es` (namespace `teamGuide`). Os nomes de telas e botões citados vêm das mensagens reais do app em cada idioma, não de texto digitado à mão; o guia não cita telas que o app não tem.
- **Pontos de entrada** no app, escolhidos para aparecer quando o cliente tem o problema:
  - no modal de análise de alucinação, um link para o guia nos achados com causa `CONFLICTING_BASE` (base com informações que se contradizem ou se misturam);
  - na tela de treinamento do agente, um aviso discreto com o link quando a base já está grande;
  - na página **Ajuda**, um cartão que lista o guia.
- Sem item novo no menu lateral e sem cartão na tela inicial (decisão: só os pontos contextuais, para não poluir).
- Sem mudança de backend, contratos, banco ou migrations.

## Capabilities

### New Capabilities
- `agent-team-guide`: guia "Time de Atendentes de IA" (conteúdo, rotas no app e na LP, idiomas, textos copiáveis) e seus pontos de entrada (modal de alucinação, treinamento, Ajuda, LP).

### Modified Capabilities
<!-- Nenhum. `landing-page` ganha só um link para uma rota nova, sem mudar requisito; `app-help` e `app-navigation` ainda estão na change não arquivada `pagina-ajuda-e-menu-avancado`, então não existem em `openspec/specs/` e não recebem delta aqui. -->

## Impact

- Frontend apenas: nova rota `frontend/src/app/app/guia/time-de-atendentes/`, rotas públicas em `frontend/src/app/lp/guia-time-de-atendentes/` (e `[locale]`), componente compartilhado em `frontend/src/components/team-guide/`, `lib/landing.ts` (caminhos), `hallucination-modal.tsx`, a página de treinamento (`agents/[id]/trainings/page.tsx`), `app/app/help/page.tsx` e `gptthink-landing.tsx`, mais testes ao lado de cada um.
- Dicionários novos `teamGuide.json` nos três idiomas, registrados em `frontend/src/i18n/config.ts`.
- Pré-condição de conteúdo: o guia manda criar o atendente de Recepção com a função **Recepção** (template com os campos de atendente de destino e a lista de transferências). Ela precisa estar publicada em Backoffice → Funções antes de o guia ir para produção; hoje ela só existe como exemplo da skill `gptthink-criar-funcao`.
- Dependência de ordem: a Ajuda (`/app/help`) já está no código, mas a spec dela ainda não foi arquivada; o cartão do guia só depende da página existir.
