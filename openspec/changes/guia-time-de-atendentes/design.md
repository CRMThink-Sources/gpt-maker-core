# Design

## Context

Ver `proposal.md` (Why) e `specs/agent-team-guide/spec.md` (requisitos). Estado atual relevante:

- O `/app` traduz com `useT(namespace)` (`@/i18n`, `'use client'`, depende do provider); a LP é de servidor e traduz com `translatorFor(locale, namespace)` (`components/landing/landing-t.ts`). Os dicionários ficam em `src/i18n/messages/{pt-BR,en,es}/*.json` e são registrados em `src/i18n/config.ts`.
- A LP vive em `/lp/gptthink` (pt-BR) e `/lp/gptthink/[locale]` (en, es, com `dynamicParams = false` e 404 nos demais), usando `landingMetadata`, `landingPath` e `landingLocaleFromParam` de `lib/landing.ts`. `app/lp/layout.tsx` carrega Montserrat e Inter; o `/app` usa fonte do sistema e Tailwind com `brand-*`.
- Transferência entre atendentes no GPTThink não é uma aba do atendente: vem da **função** (`transfers` + campos `AGENT` do template, com `instructions` e `returnOnFinish` definidos pelo template). Dos templates semeados no repositório (SDR, Suporte, Pós-venda, Agendamento), nenhum a usa; o exemplo `RECEPCAO` da skill `gptthink-criar-funcao` usa (Vendas, Suporte e Financeiro). O cliente só escolhe o atendente de destino de cada campo. Cada atendente já ganha um chatbot no Bitrix24; o vínculo ao canal é a faixa "Canal de atendimento" (`agentChannel.json`).
- O artefato de origem é um HTML único (CSS próprio, SVG desenhado por JS com `ResizeObserver`, botões de copiar, FAQ em `<details>`). Ele usa o tema azul/amarelo do próprio artefato, fontes Outfit e Inter e `light-dark()`.
- A análise de alucinação (`agents/hallucination-modal.tsx`) já traz `finding.cause` com `CONFLICTING_BASE`. A página de treinamento é `agents/[id]/trainings/page.tsx` e já tem a lista de treinamentos em memória. A Ajuda é `app/help/page.tsx`.

## Goals / Non-Goals

**Goals:**
- Um único conteúdo do guia, sem duplicar texto entre `/app` e `/lp`.
- Tradução completa em pt-BR, en e es, com nomes de tela iguais aos do app.
- Funcionar sem JavaScript no que for possível (a LP é de servidor): conteúdo e FAQ legíveis sem hidratação; só o mapa animado e o botão de copiar precisam de cliente.

**Non-Goals:**
- Editar o guia pelo backoffice ou guardá-lo no banco (conteúdo fica no código e nos dicionários).
- Reproduzir pixel a pixel o tema do artefato: o guia adota a identidade de cada superfície (`brand-*` no app, `lp-*` na LP).
- Medir cliques ou criar métricas de uso do guia.
- Mexer em menu lateral, tela inicial, backend, contratos ou banco.

## Decisions

### D1. Componente único recebendo `t`, com "casca" por superfície
`components/team-guide/team-guide.tsx` exporta `TeamGuide({ t, variant })`, onde `t` é uma função de tradução (mesmo tipo de `LandingT`) e `variant` é `'app' | 'lp'`. Ele não chama `useT` nem `translatorFor`: quem o usa injeta o tradutor.
- `/app/guia/time-de-atendentes/page.tsx` (cliente) usa `useT('teamGuide')` e renderiza dentro do shell, com `PageHeader` e `Card`.
- `/lp/guia-time-de-atendentes/page.tsx` e `[locale]/page.tsx` (servidor) usam `translatorFor(locale, 'teamGuide')` e renderizam com o cabeçalho, o seletor de idioma e o rodapé da LP.
- Só estas partes são `'use client'`: `RoutingMap` (SVG com `ResizeObserver` e animação) e `CopyText` (clipboard). O resto é de servidor, e funciona nos dois contextos porque o componente não usa hooks.

*Alternativas:* duas implementações (uma por superfície), descartada porque o texto divergiria; iframe do artefato, descartada porque quebra tema, idioma e a regra de não depender de serviço externo.

### D2. Conteúdo estruturado nos dicionários, modelos de treinamento em código
`teamGuide.json` traz títulos, parágrafos, passos, FAQ e os modelos de treinamento. A estrutura (quantos passos, quais áreas, quais perguntas) fica em constantes em `team-guide/content.ts` (`STEP_IDS`, `AREA_IDS` = vendas, suporte, financeiro, `FAQ_IDS`), no padrão de `LANDING_FAQ_IDS`. O teste de cobertura garante que toda chave usada exista nos três idiomas.
Os modelos (um por área) usam o limite do app, `TRAINING_TEXT_MAX` (1028, de `@gptmaker/contracts`), importado em vez de repetido, e um teste falha se algum modelo, em qualquer idioma, passar dele (spec: "Limite dos modelos").

### D3. Nomes de interface vêm das mensagens reais, por referência
O passo a passo cita telas e botões: "Novo atendente" (`home`), as abas "Função", "Treinamentos", "Intenções" e "Gatilhos" (`agentDetail.tabs`), a faixa "Canal de atendimento" e o botão "Colocar para atender" (`agentChannel.bar`), a ação "Transferir para atendente" (`triggers.actions.TRANSFER_TO_HUMAN`) e o gatilho "Atendente sem resposta" (`triggers.events.onLackKnowLedge`). Em vez de digitar de novo, o `teamGuide.json` usa **valores copiados dos dicionários do app** e um teste compara cada rótulo citado com a chave de origem (por exemplo `agentForm.*`, `intentions.*`, `triggers.*`) nos três idiomas, falhando quando divergirem. Os rótulos que pertencem ao Bitrix24 (Contact Center) não têm chave no app e ficam só no guia. Os nomes do artefato que o app não tem ("Regras de transferência", "Devolver ao finalizar", "Bots", "Perfil e Trabalho") ficam de fora, e um teste garante que não reapareçam (spec: "Sem telas do GPTMaker").

### D4. Mapa de roteamento: SVG responsivo com rótulo textual
`RoutingMap` reaproveita a lógica do artefato (posições calculadas pela largura, barramento com ramos, token animado por `animateMotion`), portada para React com `useRef` + `ResizeObserver` e estado de largura. Diferenças deliberadas:
- Desenha em JSX a partir da largura (sem `innerHTML`), com os textos vindos de `t`.
- `role="img"` com `aria-label` e um `<ul class="sr-only">` equivalente descrevendo o fluxo (spec: descrição para leitores de tela).
- `prefers-reduced-motion` desliga o `<circle>` animado (como no artefato), por `matchMedia` no efeito para não quebrar a renderização de servidor: o primeiro render é estático e a animação só entra após montar.
- Cores via variáveis de cada superfície, com o azul do artefato como valor padrão do componente.

### D5. Rotas e caminhos
`lib/landing.ts` ganha `TEAM_GUIDE_BASE_PATH = '/lp/guia-time-de-atendentes'`, `teamGuideLandingPath(locale)` e `TEAM_GUIDE_APP_PATH = '/app/guia/time-de-atendentes'`, seguindo `landingPath` (pt-BR sem sufixo; en e es com sufixo; `landingLocaleFromParam` reaproveitado para o 404 dos demais). `generateMetadata` por idioma, com canonical e `hreflang`. O link na LP atual usa `teamGuideLandingPath(locale)`.

### D6. Pontos de entrada
- **Modal de alucinação:** em cada achado com `cause === 'CONFLICTING_BASE'`, um `<a target="_blank" rel="noopener noreferrer">` ao lado do texto da causa. Nova aba, para não perder o diagnóstico em andamento (spec). Texto em `hallucination.json`.
- **Treinamento:** `TeamGuideHint` mostra o aviso quando o total de treinamentos **do agente** (`listing.page.total`, sem filtro ativo) é `>= TEAM_GUIDE_HINT_MIN_TRAININGS` (20); `usage.trainings.used` não serve, porque soma todos os agentes do tenant e a chave `localStorage` `teamGuideHint:dismissed:<agentId>` não existe. Lê o `localStorage` em efeito (inicia oculto, para não piscar nem divergir da renderização de servidor). O limite é uma constante única, fácil de ajustar.
- **Ajuda:** novo cartão `Card` acima do bloco de suporte, com botão `buttonClass('secondary')` para o guia.

### D7. Testes
Vitest + Testing Library, ao lado do código, em português: render do guia nos três idiomas (sem chave `teamGuide.` vazando), cópia (sucesso e recusa), contador de caracteres, limite de 1028, mapa (estático com movimento reduzido), 404 das rotas da LP (padrão de `routes.test.ts`), link no modal (só para `CONFLICTING_BASE`), aviso no treinamento (limiar, dispensa, persistência) e cartão na Ajuda.

## Risks / Trade-offs

- [A função Recepção não está publicada quando o guia for ao ar e o passo 2 ensina algo que o cliente não encontra] → pré-condição do deploy: publicar a função em Backoffice → Funções (ou ajustar o guia) antes do merge em `master`; registrado na tarefa 5.2.
- [Nome de tela no guia diverge do app e ensina o botão errado] → teste de D3 compara com as chaves reais e proíbe os nomes do GPTMaker; revisão manual dos três idiomas antes do PR.
- [Conteúdo traduzido (en, es) com exemplos que não fazem sentido para o idioma] → exemplos adaptados por idioma (spec), revisados por quem fala o idioma; a agência é identificada como exemplo fictício.
- [Hidratação divergente no aviso do treinamento e no mapa] → ambos iniciam no estado neutro (oculto / estático) e só mudam após montar.
- [Limiar de 20 treinamentos é um palpite] → constante única; ajustar depois de olhar a distribuição real de treinamentos por agente.
- [Duas superfícies com identidade visual diferente] → só a casca muda; o conteúdo e a estrutura são os mesmos, e variáveis de cor isolam as diferenças.

## Migration Plan

Frontend apenas, sem migração. Deploy normal (merge em `develop` → staging). Rollback: reverter o PR; nenhuma rota existente muda de comportamento (só links e um cartão novos).

## Open Questions

- Texto exato das chamadas ("Ver o guia: time de atendentes" etc.) em en e es: pode ser ajustado na revisão sem mudar spec nem tarefas.
