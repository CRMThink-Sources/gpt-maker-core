# Spec Delta

## MODIFIED Requirements

### Requirement: Notificações no idioma do tenant
As notificações Bitrix (`credit80`, `creditZero`, `paymentFailed`, `modelDowngraded`) SHALL ser emitidas no `locale` do tenant, com datas formatadas nesse idioma. Os avisos automáticos de ativação do trial e de vencimento da fatura SHALL sair no `locale` do tenant a partir dos textos das regras configuráveis (spec `automatic-notifications`), com queda para pt-BR quando a regra não tiver o idioma. O aviso de vencimento SHALL deixar de usar texto fixo no código e de depender do evento de fim de período da plataforma.

#### Scenario: Alerta de 80% em espanhol
- **WHEN** o consumo atinge 80% e o tenant tem `locale = es`
- **THEN** a notificação enviada ao Bitrix está em espanhol

#### Scenario: Aviso de vencimento em inglês
- **WHEN** uma regra de vencimento tem texto em inglês e o tenant tem `locale = en`
- **THEN** o aviso enviado ao Bitrix está em inglês, com a data formatada em inglês
