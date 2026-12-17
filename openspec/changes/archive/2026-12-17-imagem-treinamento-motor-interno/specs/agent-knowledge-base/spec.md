## ADDED Requirements

### Requirement: Imagem do trecho usado na resposta
Quando a resposta do motor interno usar o trecho de um treinamento de texto que tem imagem, o sistema MUST entregar essa imagem ao cliente junto da resposta. A imagem de trecho que a resposta não usou MUST NOT ser enviada, e imagem removida MUST NOT ser enviada. O cliente MUST NOT ver o marcador usado internamente.

#### Scenario: Resposta usa o texto com imagem
- **WHEN** o cliente pergunta algo que um treinamento com imagem responde
- **THEN** ele recebe a resposta e a imagem

#### Scenario: Trecho recuperado e não usado
- **WHEN** a busca traz um trecho com imagem e a resposta não o usa
- **THEN** nenhuma imagem é enviada
