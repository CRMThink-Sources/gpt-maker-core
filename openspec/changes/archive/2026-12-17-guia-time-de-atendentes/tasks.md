# Tasks

## 1. Base: caminhos, estrutura e dicionários

- [x] 1.1 Em `frontend/src/lib/landing.ts`, adicionar `TEAM_GUIDE_APP_PATH`, `TEAM_GUIDE_BASE_PATH` e `teamGuideLandingPath(locale)`; criar teste em `lib/landing.test.ts` cobrindo pt-BR sem sufixo, en/es com sufixo e rejeição de `pt-BR`/`fr` em `landingLocaleFromParam`; verificar com `npx vitest run src/lib/landing.test.ts` (em `frontend/`)
- [x] 1.2 Criar `frontend/src/components/team-guide/content.ts` com `STEP_IDS`, `AREA_IDS` (vendas, suporte, financeiro), `FAQ_IDS` e `TEAM_GUIDE_HINT_MIN_TRAININGS` (20); o limite dos modelos vem de `TRAINING_TEXT_MAX` de `@gptmaker/contracts` (não repetir o número); verificar com `npm run typecheck`
- [x] 1.3 Escrever `teamGuide.json` em `pt-BR` (conteúdo do artefato adaptado ao fluxo real: por que, Recepção × atendentes de área, passo a passo, modelos de treinamento de Vendas/Suporte/Financeiro, conversa, FAQ, rótulos do mapa, índice, chamada de instalar) e registrar o namespace `teamGuide` nos três idiomas em `src/i18n/config.ts`; verificar com `npm run typecheck`
- [x] 1.4 Traduzir `teamGuide.json` para `en` e `es`, adaptando destinos e modelos de treinamento ao idioma; verificar com o teste de cobertura existente de i18n (`src/i18n/i18n.test.tsx`) e com um teste novo que compara as chaves dos três idiomas e falha se algum modelo passar de `TRAINING_TEXT_MAX`
- [x] 1.5 Alinhar os nomes de tela citados aos dicionários reais do app (`home`, `agentDetail.tabs`, `agentChannel.bar`, `triggers`) nos três idiomas e criar o teste que compara cada rótulo citado com a chave de origem; o mesmo teste falha se o guia citar "Regras de transferência", "Devolver ao finalizar", "Bots" ou "Perfil e Trabalho" (ou os equivalentes em en/es); conferir também o nome da função Recepção e dos campos de atendente de destino no exemplo `recepcao.json` (e nas traduções dele); verificar com o teste passando

## 2. Componentes do guia

- [x] 2.1 Criar `components/team-guide/copy-text.tsx` (cliente): texto, contador "N de L caracteres" e botão "Copiar texto" com os estados Copiado e "Selecione e copie o texto"; testar cópia com sucesso, recusa do clipboard e o texto copiado ser exatamente o exibido (`copy-text.test.tsx`)
- [x] 2.2 Criar `components/team-guide/routing-map.tsx` (cliente): SVG responsivo em JSX, `role="img"` + lista `sr-only` equivalente, legenda, token animado só após montar e sem animação com `prefers-reduced-motion`; testar a lista textual, a ausência de animação com movimento reduzido e que não há `innerHTML` (`routing-map.test.tsx`)
- [x] 2.3 Criar `components/team-guide/team-guide.tsx` (servidor, sem hooks) recebendo `t` e `variant`: índice de âncoras, antes/depois, papéis, passo a passo, modelos de treinamento, conversa de exemplo, FAQ em `<details>`; testar a ordem das seções, as âncoras e que nenhuma chave `teamGuide.` vaza nos três idiomas (`team-guide.test.tsx`)

## 3. Rotas

- [x] 3.1 Criar `app/app/guia/time-de-atendentes/page.tsx` (usa `useT('teamGuide')`, `PageHeader` e o shell do app, sem chamada ao backend); testar que renderiza para usuário somente leitura e segue o idioma ativo (`page.test.tsx`)
- [x] 3.2 Criar `app/lp/guia-time-de-atendentes/page.tsx` (pt-BR) e `[locale]/page.tsx` (en/es, `dynamicParams = false`, 404 nos demais) com `generateMetadata` (título, descrição, canonical, `hreflang`), cabeçalho com `LanguageSwitcher`, `lang` no conteúdo e chamada final para instalar no Market; testar 404 de `fr` e `pt-BR`, `lang` por idioma e link de instalar (`routes.test.ts` no padrão de `lp/gptthink/routes.test.ts`)
- [x] 3.3 Adicionar na LP atual (`gptthink-landing.tsx`) o link para o guia no idioma da página; atualizar `gptthink-landing.test.tsx` para cobrir o link nos três idiomas e conferir que a LP continua sem preços

## 4. Pontos de entrada no app

- [x] 4.1 No `hallucination-modal.tsx`, mostrar o link do guia (nova aba, `rel="noopener noreferrer"`) nos achados com causa `CONFLICTING_BASE`, com texto em `teamGuide.json` (`link.hallucination` e `hint.link`) nos três idiomas; testar que aparece para `CONFLICTING_BASE` e não aparece para `PERMISSIVE_BEHAVIOR` (`hallucination-modal.test.tsx`)
- [x] 4.2 Criar `TeamGuideHint` e usá-lo em `agents/[id]/trainings/page.tsx`: aparece com 20 treinamentos ou mais, some ao dispensar e não volta (`localStorage` por agente), inicia oculto até montar; textos nos três idiomas; testar 25 treinamentos (aparece), 8 (não aparece) e dispensar + recarregar (`trainings/page.test.tsx` e `team-guide-hint.test.tsx`)
- [x] 4.3 Em `app/app/help/page.tsx`, adicionar o cartão do guia acima do bloco de suporte, com textos em `teamGuide.json` (`link.help.*`) nos três idiomas; testar que o cartão aparece mesmo sem `supportUrl` e leva ao guia (`help/page.test.tsx`)
- [x] 4.4 Testar a ausência de entradas fora do combinado: o menu lateral e a lista de agentes não mostram o guia (`app-shell.test.tsx` e `page.test.tsx` da home)

## 5. Verificação final

- [x] 5.1 Rodar o CI local: `npm run build -w @gptmaker/contracts`, `npm run format:check && npm run lint && npm run typecheck && npm run depcruise`, `npm test` e `npm run build` (rotas novas do Next); registrar eventuais falhas conhecidas listadas em "Pontos a confirmar" do `CLAUDE.md` sem confundi-las com regressão
- [x] 5.2 Conferir no navegador (`npm run dev -w frontend`) o guia em `/app/guia/time-de-atendentes` e em `/lp/guia-time-de-atendentes{,/en,/es}`: mapa em telas de 360 px sem rolagem horizontal, movimento reduzido, tema do app × LP, os três idiomas e os três pontos de entrada; seguir o passo a passo no app real (staging) e confirmar que a função Recepção está publicada em Backoffice → Funções e que cada passo funciona como descrito (pré-condição do deploy em produção)
- [x] 5.3 Passar o `revisor-frontend` no diff e registrar o resultado; corrigir o que ele apontar como bloqueante

## 6. Banner na tela inicial

- [x] 6.1 `TeamGuideBanner` (dispensável, `useDismissed` compartilhado com o aviso do treinamento) na tela inicial de agentes, com textos em pt-BR/en/es e testes
- [x] 6.2 Spec: requisito "Banner na tela inicial" e fim da proibição de cartão na tela inicial
- [x] 6.3 Botão fixo "Guia do time de atendentes" no cabeçalho da tela inicial, independente do banner

> Nota (2026-12-17): tarefas 5.2 marcadas a pedido do responsável para o arquivamento; a execução delas não foi verificada nesse momento.
