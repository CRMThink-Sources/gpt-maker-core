# engine-mcp-oauth Specification

## Purpose

Permite que o cliente conecte ao agente de motor interno servidores MCP que exigem OAuth, com a autorização conduzida pelo próprio ThinkFlow: o usuário aprova na janela do provedor e a conexão passa a valer, sem copiar códigos, e o ThinkFlow mantém e renova a autorização com os tokens cifrados.

## ADDED Requirements

### Requirement: Iniciar a autorização
Ao cadastrar uma conexão com autenticação OAuth num agente de motor interno, o sistema MUST descobrir os dados de autorização do servidor, registrar-se como cliente no provedor quando ele permitir, e guardar a conexão como aguardando autorização, devolvendo o endereço de autorização do provedor. A autorização MUST usar PKCE e um `state` aleatório de uso único ligado à conexão, ao agente e ao tenant. Se o servidor não oferecer OAuth utilizável, o cadastro MUST ser recusado com mensagem clara e nenhuma conexão MUST ficar salva. Os endereços de autorização, de token, de registro e de revogação informados pelo provedor MUST ser `https` (`http` só em desenvolvimento) e MUST ser descartados se não forem. Conexão aguardando autorização MUST NOT contar como conectada nem oferecer ferramentas ao modelo.

#### Scenario: Servidor com OAuth
- **WHEN** o administrador cadastra um servidor MCP que exige OAuth
- **THEN** a conexão fica aguardando autorização e a tela oferece o botão "Autorizar" que abre a página do provedor em nova janela

#### Scenario: Endereço do provedor inseguro
- **WHEN** o provedor informa um endereço de autorização que não é `https`
- **THEN** o cadastro é recusado e o endereço não é devolvido ao portal

#### Scenario: Servidor sem OAuth utilizável
- **WHEN** o servidor não expõe dados de autorização nem permite o registro do cliente
- **THEN** o cadastro é recusado com uma mensagem que explica que a conexão por OAuth não é possível com esse servidor

### Requirement: Concluir a autorização pelo retorno do provedor
Ao voltar do provedor, o sistema MUST receber o retorno na API do ThinkFlow, validar o `state` (existente, não usado, não expirado, da conexão certa) e trocar o `code` pelos tokens, passando o verificador PKCE. Se válido, a conexão MUST virar conectada, as ferramentas MUST ser listadas inativas e a janela MUST mostrar que pode ser fechada; a tela do portal MUST refletir o novo estado sem recarregar manualmente. O `state` MUST ser de uso único e consumido de forma atômica: dois retornos simultâneos com o mesmo `state` MUST resultar em uma única troca de `code`. Tenant, agente e conexão MUST vir do fluxo guardado, nunca de parâmetro do retorno. Retorno com `state` inválido, repetido ou expirado, ou com erro do provedor, MUST NOT alterar a conexão conectada e MUST mostrar uma mensagem simples, sem refletir o que veio na URL. Se listar as ferramentas falhar depois da troca, a conexão MUST ficar em erro e poder ser autorizada de novo. A página de retorno MUST impedir cache e envio do endereço a terceiros, e o aviso ao portal MUST ir só à origem que iniciou a autorização e MUST NOT conter `code` nem token. O `code` e os tokens MUST NOT ir para log, URL de resposta nem mensagem de erro.

#### Scenario: Autorização aprovada
- **WHEN** o usuário aprova na janela do provedor e o provedor redireciona de volta
- **THEN** a conexão vira conectada, as ferramentas são listadas e o portal mostra o novo estado

#### Scenario: Retornos simultâneos
- **WHEN** dois retornos com o mesmo `state` chegam ao mesmo tempo
- **THEN** só um troca o `code` e o outro recebe a resposta de autorização já usada

#### Scenario: Retorno repetido
- **WHEN** o mesmo retorno chega uma segunda vez
- **THEN** nada muda e a janela informa que a autorização já foi concluída ou é inválida

#### Scenario: State de outra conexão ou tenant
- **WHEN** chega um retorno com `state` que pertence a outra conexão ou a outro tenant
- **THEN** a conexão em questão não é alterada

#### Scenario: Usuário nega
- **WHEN** o usuário nega o acesso no provedor
- **THEN** a conexão continua aguardando autorização e a tela permite autorizar de novo ou cancelar

#### Scenario: Autorização expirada
- **WHEN** a autorização pendente passa de 30 minutos sem conclusão
- **THEN** o retorno é recusado e a tela pede para autorizar de novo

### Requirement: Tokens guardados e renovados
Os tokens de acesso e de renovação e os dados do cliente registrado MUST ser guardados cifrados por conexão e MUST NOT ser devolvidos pela API. O sistema MUST renovar o token de acesso antes de usá-lo quando estiver vencido ou perto de vencer, sem intervenção do usuário, de forma que duas chamadas simultâneas não renovem em duplicidade. Se a renovação for recusada pelo provedor, a conexão MUST passar a "precisa autorizar de novo", deixar de oferecer ferramentas e MUST avisar o administrador no portal.

#### Scenario: Token vencido
- **WHEN** o agente usa uma ferramenta e o token de acesso venceu, mas o de renovação é válido
- **THEN** o token é renovado e a ferramenta executa normalmente

#### Scenario: Renovação recusada
- **WHEN** o provedor recusa a renovação
- **THEN** a ferramenta não é executada, o modelo recebe que a ação não está disponível e a conexão aparece como "precisa autorizar de novo"

#### Scenario: Conexões simultâneas
- **WHEN** duas conversas do mesmo agente usam a mesma conexão com token vencido ao mesmo tempo
- **THEN** o token é renovado uma vez e as duas chamadas usam o novo

### Requirement: Reautorizar, cancelar e remover
O administrador MUST poder autorizar de novo, por uma ação própria no portal, uma conexão aguardando ou com autorização perdida (a ação devolve um novo endereço de autorização), e cancelar uma pendência; a ação MUST exigir permissão de gerência e responder como não encontrada para conexão de outro tenant. Remover a conexão MUST apagar os tokens e, quando o provedor oferecer revogação, MUST pedir a revogação do token sem que a falha dela impeça a remoção. A edição de uma conexão OAuth que mude a URL ou o tipo MUST exigir nova autorização.

#### Scenario: Reautorizar
- **WHEN** a autorização foi perdida e o administrador clica em "Autorizar"
- **THEN** um novo fluxo é iniciado e, ao concluir, a conexão volta a conectada com as ferramentas já ativadas anteriormente

#### Scenario: Reautorizar conexão de outro tenant
- **WHEN** um administrador tenta reautorizar a conexão de outro tenant
- **THEN** o sistema responde que a conexão não foi encontrada

#### Scenario: Remover conexão
- **WHEN** o administrador remove uma conexão OAuth
- **THEN** a linha e os tokens são apagados e, se possível, o token é revogado no provedor

#### Scenario: Mudar a URL
- **WHEN** o administrador altera a URL de uma conexão OAuth conectada
- **THEN** a conexão volta a aguardar autorização e deixa de oferecer ferramentas até ser autorizada
