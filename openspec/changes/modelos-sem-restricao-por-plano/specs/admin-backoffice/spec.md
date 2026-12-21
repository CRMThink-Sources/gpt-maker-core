## MODIFIED Requirements

### Requirement: Gestão de direitos dos planos
O sistema MUST permitir a operadores `ADMIN` cadastrar e editar, para cada plano do SPA de Planos (lido via `crmthink-platform`), os direitos do GPTMaker: créditos por ciclo, limites de treinamento e, para pacotes, a quantidade de créditos. Os modelos de IA MUST NOT variar por plano e não fazem parte desses direitos. Preço, intervalo e preço no Stripe MUST ser mantidos no SPA, não no backoffice. Alterações de direitos MUST NOT afetar assinaturas vigentes até o próximo ciclo.

#### Scenario: Editar plano com assinantes
- **WHEN** um plano com assinaturas ativas é editado
- **THEN** as novas condições valem para assinantes a partir do próximo ciclo

#### Scenario: Plano sem seleção de modelos
- **WHEN** um operador `ADMIN` abre o cadastro dos direitos de um plano
- **THEN** a tela não oferece escolha de modelos permitidos
