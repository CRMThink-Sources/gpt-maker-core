## MODIFIED Requirements

### Requirement: Efeitos dos eventos de assinatura
O sistema MUST manter uma projeção local da assinatura do tenant (status, modalidade, plano, período, versão, `grace_until`) atualizada pelos eventos e aplicar os efeitos abaixo, todos idempotentes:
- `subscription.activated` e `subscription.renewed`: virada de ciclo (ver `credit-billing`), limpar carência e reativar agentes inativados por `SUBSCRIPTION_EXPIRED`.
- `subscription.plan_changed` com efeito `immediate`: `GRANT` proporcional da diferença de créditos (`remainingFraction` × (créditos do novo plano − créditos do plano anterior), arredondado para baixo, somente se positivo) e aplicação dos novos limites; com efeito `next_period`: novos limites e créditos a partir da próxima renovação. A troca de plano MUST NOT alterar o modelo de nenhum agente.
- `subscription.past_due`: `grace_until` = momento da falha (`occurredAt`) + 1 dia; se esse instante cair no sábado ou no domingo (horário de Brasília), passa para segunda no mesmo horário. Novas falhas durante a carência não estendem o prazo. Aviso `PAYMENT_FAILED` aos destinatários de avisos.
- `subscription.recovered`: limpar `grace_until`.
- `subscription.cancel_scheduled`: exibir ao tenant a data de encerramento; nenhum efeito sobre créditos.
- `subscription.ended`: expirar o saldo positivo das carteiras e inativar agentes com motivo `SUBSCRIPTION_EXPIRED`.
- `subscription.period_ending` (somente modalidade `manual`, a 3, 2 e 1 dia do fim): aviso `PERIOD_ENDING` aos destinatários de avisos.

#### Scenario: Carência esgotada
- **WHEN** `grace_until` vence e a assinatura continua `past_due`
- **THEN** os agentes do tenant são inativados com motivo `SUBSCRIPTION_EXPIRED` e as mensagens deixam de ser encaminhadas ao GPTMaker

#### Scenario: Falha às vésperas do fim de semana
- **WHEN** o pagamento falha na sexta-feira às 10:00 (horário de Brasília)
- **THEN** a carência vai até segunda-feira às 10:00, e os agentes só são inativados se a assinatura continuar `past_due` depois disso

#### Scenario: Pagamento regularizado na carência
- **WHEN** chega `subscription.recovered` ou `subscription.renewed` antes de `grace_until`
- **THEN** a carência é limpa e nenhum agente é inativado

#### Scenario: Stripe sem aviso prévio
- **WHEN** uma assinatura de modalidade `stripe` se aproxima do fim do ciclo
- **THEN** nenhum aviso de expiração é enviado; o tenant só é avisado se o pagamento falhar

#### Scenario: Upgrade no meio do ciclo
- **WHEN** chega `subscription.plan_changed` imediato de um plano de 1000 para um de 3000 créditos com `remainingFraction` 0,5
- **THEN** o sistema lança `GRANT` de 1000 créditos na carteira `PLAN` e aplica os limites do novo plano

#### Scenario: Downgrade com modelo não permitido
- **WHEN** um downgrade passa a valer e um agente usa um modelo que o plano anterior oferecia
- **THEN** o agente continua com o mesmo modelo e nenhum aviso de troca de modelo é enviado, porque o plano não restringe modelos
