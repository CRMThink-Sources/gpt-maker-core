## ADDED Requirements

### Requirement: Modelo inicial de agente novo
O sistema MUST permitir ao operador `ADMIN` marcar no máximo um modelo do catálogo como **modelo
inicial de agente novo**, separado do modelo padrão, e esse modelo MAY ser interno. Marcar um
modelo MUST desmarcar o anterior, e o operador MUST poder desmarcar, sem marcar outro. A marca MUST
exigir modelo ativo e não removido e MUST ser recusada para modelo que se sabe sem suporte a
ferramentas. Enquanto marcado, o modelo MUST NOT ser desativado nem removido. A marca MUST ser
registrada na auditoria do backoffice com autor e data. O modelo padrão do catálogo MUST continuar
sendo o fallback universal e MUST continuar sem poder ser interno; a marca MUST NOT alterá-lo.

O modelo inicial MUST ser o modelo com que um agente nasce quando o tenant não escolhe outro: o
formulário de criação do portal MUST vir com ele selecionado, e a criação sem modelo informado
MUST usá-lo. Ele só vale para o tenant que pode usá-lo agora (modelo ativo e atribuível, motor
próprio ligado e liberação por portal, quando for interno); caso contrário, o sistema MUST usar o
modelo padrão do catálogo, sem erro. A lista de modelos do portal MUST indicar qual é o modelo
inicial. Mudar a marca MUST NOT alterar o modelo de agentes já existentes.

#### Scenario: Marcar modelo interno como inicial
- **WHEN** o operador marca um modelo interno ativo como inicial para agentes novos
- **THEN** o modelo fica marcado, a marca anterior some, o padrão do catálogo continua o mesmo e a auditoria registra a alteração

#### Scenario: Agente novo nasce no modelo inicial
- **WHEN** um tenant que pode usar o modelo inicial abre o formulário de criação ou cria um agente sem informar o modelo
- **THEN** o modelo inicial vem selecionado e o agente é criado com ele

#### Scenario: Tenant sem acesso ao modelo inicial
- **WHEN** existe um modelo inicial interno, mas o motor próprio está desligado ou o portal do tenant não está liberado
- **THEN** o formulário e a criação sem modelo usam o modelo padrão do catálogo, sem erro

#### Scenario: Tenant escolhe outro modelo
- **WHEN** o tenant escolhe no formulário outro modelo disponível a ele
- **THEN** o agente é criado com o modelo escolhido, não com o inicial

#### Scenario: Marca recusada
- **WHEN** o operador tenta marcar como inicial um modelo inativo, removido ou sem suporte a ferramentas
- **THEN** o sistema recusa e a marca atual permanece

#### Scenario: Desativar ou remover o modelo inicial
- **WHEN** o operador tenta desativar ou remover o modelo marcado como inicial
- **THEN** o sistema recusa e pede que a marca seja trocada ou removida antes

#### Scenario: Desmarcar
- **WHEN** o operador desmarca o modelo inicial
- **THEN** agentes novos voltam a nascer no modelo padrão do catálogo e os agentes existentes não mudam

#### Scenario: Agentes existentes
- **WHEN** o operador marca ou troca o modelo inicial
- **THEN** nenhum agente existente muda de modelo
