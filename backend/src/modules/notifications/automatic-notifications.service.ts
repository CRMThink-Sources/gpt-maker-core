import { Injectable, Logger } from '@nestjs/common';
import { toLocale } from './messages';
import {
  type EligibleTenant,
  type NotificationRuleRow,
  NotificationRuleRepository,
  invoiceDedupeKey,
  trialDedupeKey,
} from './notification-rule.repository';
import { NotificationService } from './notification.service';
import { daysUntil, renderRuleMessage } from './rule-message';

export interface AutomaticRunResult {
  rules: number;
  eligible: number;
  enqueued: number;
}

/**
 * Avalia as regras de aviso automático e enfileira o aviso dos portais elegíveis (spec
 * automatic-notifications; design 3). Idempotente: a chave de deduplicação (regra, e período no
 * vencimento) e o índice único de `notification_log` garantem um aviso por regra, mesmo com o job
 * rodando de novo ou em dois workers.
 */
@Injectable()
export class AutomaticNotificationsService {
  private readonly logger = new Logger(AutomaticNotificationsService.name);

  constructor(
    private readonly rules: NotificationRuleRepository,
    private readonly notifications: NotificationService,
  ) {}

  async run(now = new Date()): Promise<AutomaticRunResult> {
    const result: AutomaticRunResult = { rules: 0, eligible: 0, enqueued: 0 };
    const tightest = new Map<string, number>();
    const evaluated: Array<{ rule: NotificationRuleRow; targets: EligibleTenant[] }> = [];
    for (const rule of await this.rules.listEnabled()) {
      result.rules += 1;
      try {
        const targets = await this.rules.eligible(rule, now);
        result.eligible += targets.length;
        evaluated.push({ rule, targets });
        if (rule.type === 'INVOICE_DUE') {
          for (const { tenantId } of targets) {
            tightest.set(tenantId, Math.min(tightest.get(tenantId) ?? rule.days, rule.days));
          }
        }
      } catch (error) {
        // Uma regra com problema não pode impedir as outras.
        this.logger.error({ alert: true, err: error, ruleId: rule.id }, 'regra de aviso falhou');
      }
    }
    for (const { rule, targets } of evaluated) {
      for (const target of targets) {
        // Vencimento: com mais de uma regra já cobrindo o portal, só a de menor prazo sai, para os
        // avisos de 3 e de 1 dia não chegarem juntos (regra nova ou aviso atrasado).
        if (rule.type === 'INVOICE_DUE' && tightest.get(target.tenantId) !== rule.days) continue;
        if (await this.enqueue(rule, target, now)) result.enqueued += 1;
      }
    }
    return result;
  }

  /** Quantos portais a regra alcançaria agora; mostrado ao salvar a regra no backoffice. */
  async countEligible(rule: Pick<NotificationRuleRow, 'id' | 'type' | 'days'>): Promise<number> {
    const targets = await this.rules.eligible(rule, new Date());
    return targets.length;
  }

  private enqueue(rule: NotificationRuleRow, target: EligibleTenant, now: Date): Promise<boolean> {
    const { periodEnd } = target;
    if (rule.type === 'INVOICE_DUE' && periodEnd) {
      return this.notifications.notify({
        tenantId: target.tenantId,
        type: 'INVOICE_DUE',
        dedupeKey: invoiceDedupeKey(rule.id, periodEnd),
        message: (locale) =>
          renderRuleMessage(rule.messages, locale, {
            daysLeft: daysUntil(periodEnd, now),
            periodEnd,
            portal: target.domain,
          }),
      });
    }
    return this.notifications.notify({
      tenantId: target.tenantId,
      type: 'TRIAL_ACTIVATION',
      dedupeKey: trialDedupeKey(rule.id),
      message: (locale) =>
        renderRuleMessage(rule.messages, toLocale(locale), { portal: target.domain }),
    });
  }
}
