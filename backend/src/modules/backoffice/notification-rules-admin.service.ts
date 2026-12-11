import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  INVOICE_DUE_MIN_DAYS,
  type CreateNotificationRuleInput,
  type NotificationRulePreview,
  type NotificationRuleType,
  type NotificationRuleView,
  type TenantNotificationRuleView,
  type UpdateNotificationRuleInput,
  placeholderIssues,
} from '@gptmaker/contracts';
import { eq } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import { tenant } from '../../shared/database/schema/index';
import { DomainError } from '../../shared/http/api-exception.filter';
import {
  AutomaticNotificationsService,
  NotificationRuleRepository,
  type NotificationRuleRow,
} from '../notifications';
import { AuditService } from './audit.service';

const duplicate = () =>
  new DomainError(
    'NOTIFICATION_RULE_DUPLICATE',
    'Já existe uma regra desse tipo com esse número de dias.',
    HttpStatus.CONFLICT,
  );

/** Violação do índice único `(type, days)` numa corrida entre duas gravações. */
function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } } | undefined;
  return e?.code === '23505' || e?.cause?.code === '23505';
}

const NIL_UUID = '00000000-0000-0000-0000-000000000000';

const ruleNotFound = () =>
  new DomainError(
    'NOTIFICATION_RULE_NOT_FOUND',
    'Regra de aviso não encontrada.',
    HttpStatus.NOT_FOUND,
  );

export function toRuleView(row: NotificationRuleRow): NotificationRuleView {
  return {
    id: row.id,
    type: row.type,
    days: row.days,
    messages: row.messages,
    enabled: row.enabled,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Regras de aviso automático no backoffice (spec automatic-notifications): CRUD das regras globais
 * e a chave por portal. A auditoria guarda só ids, tipo, dias e estado, nunca o texto do aviso.
 */
@Injectable()
export class NotificationRulesAdminService {
  constructor(
    private readonly rules: NotificationRuleRepository,
    private readonly automatic: AutomaticNotificationsService,
    private readonly audit: AuditService,
    @Inject(DB) private readonly db: Database,
  ) {}

  async list(): Promise<NotificationRuleView[]> {
    return (await this.rules.list()).map(toRuleView);
  }

  async create(input: CreateNotificationRuleInput, actorId: string): Promise<NotificationRuleView> {
    await this.assertDaysFree(input.type, input.days);
    const row = await this.rules
      .create({ ...input, createdBy: actorId })
      .catch((error: unknown) => {
        throw isUniqueViolation(error) ? duplicate() : error;
      });
    await this.audit.record({
      actorId,
      action: 'notification_rule.create',
      entityType: 'notification_rule',
      entityId: row.id,
      after: { type: row.type, days: row.days, enabled: row.enabled },
    });
    return toRuleView(row);
  }

  async update(
    id: string,
    input: UpdateNotificationRuleInput,
    actorId: string,
  ): Promise<NotificationRuleView> {
    const current = await this.rules.find(id);
    if (!current) throw ruleNotFound();
    // O tipo não muda; os marcadores valem para o tipo da regra salva.
    const issues = placeholderIssues(current.type, input.messages);
    if (issues.length > 0) {
      throw new DomainError(
        'VALIDATION_ERROR',
        issues
          .map((issue) => `Marcador desconhecido em ${issue.locale}: {{${issue.name}}}`)
          .join('; '),
        HttpStatus.BAD_REQUEST,
        issues,
      );
    }
    if (input.days !== current.days) await this.assertDaysFree(current.type, input.days, id);
    if (current.type === 'INVOICE_DUE' && input.days < INVOICE_DUE_MIN_DAYS) {
      throw new DomainError(
        'VALIDATION_ERROR',
        'O vencimento precisa de pelo menos 1 dia de antecedência.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const row = await this.rules.update(id, input).catch((error: unknown) => {
      throw isUniqueViolation(error) ? duplicate() : error;
    });
    if (!row) throw ruleNotFound();
    await this.audit.record({
      actorId,
      action: 'notification_rule.update',
      entityType: 'notification_rule',
      entityId: id,
      before: { days: current.days, enabled: current.enabled },
      after: {
        days: row.days,
        enabled: row.enabled,
        textChanged: JSON.stringify(current.messages) !== JSON.stringify(row.messages),
      },
    });
    return toRuleView(row);
  }

  async remove(id: string, actorId: string): Promise<void> {
    const current = await this.rules.find(id);
    if (!current || !(await this.rules.remove(id))) throw ruleNotFound();
    await this.audit.record({
      actorId,
      action: 'notification_rule.delete',
      entityType: 'notification_rule',
      entityId: id,
      before: { type: current.type, days: current.days, enabled: current.enabled },
    });
  }

  /** Quantos portais a regra alcançaria agora (tela de edição). Só leitura. */
  async preview(input: {
    type: NotificationRuleType;
    days: number;
    ruleId?: string;
  }): Promise<NotificationRulePreview> {
    return {
      eligibleTenants: await this.automatic.countEligible({
        id: input.ruleId ?? NIL_UUID,
        type: input.type,
        days: input.days,
      }),
    };
  }

  async listForTenant(tenantId: string): Promise<TenantNotificationRuleView[]> {
    await this.assertTenant(tenantId);
    const [rules, disabled] = await Promise.all([
      this.rules.list(),
      this.rules.disabledRuleIds(tenantId),
    ]);
    return rules.map((rule) => ({
      rule: toRuleView(rule),
      state: !rule.enabled
        ? 'DISABLED_GLOBAL'
        : disabled.has(rule.id)
          ? 'DISABLED_TENANT'
          : 'ACTIVE',
    }));
  }

  async setForTenant(
    tenantId: string,
    ruleId: string,
    enabled: boolean,
    actorId: string,
  ): Promise<TenantNotificationRuleView[]> {
    await this.assertTenant(tenantId);
    if (!(await this.rules.find(ruleId))) throw ruleNotFound();
    if (enabled) await this.rules.enableForTenant(tenantId, ruleId);
    else await this.rules.disableForTenant(tenantId, ruleId, actorId);
    await this.audit.record({
      actorId,
      tenantId,
      action: 'notification_rule.tenant_override',
      entityType: 'notification_rule',
      entityId: ruleId,
      after: { enabled },
    });
    return this.listForTenant(tenantId);
  }

  private async assertDaysFree(
    type: NotificationRuleType,
    days: number,
    exceptId?: string,
  ): Promise<void> {
    if (await this.rules.daysTaken(type, days, exceptId)) {
      throw duplicate();
    }
  }

  private async assertTenant(tenantId: string): Promise<void> {
    const [row] = await this.db
      .select({ id: tenant.id })
      .from(tenant)
      .where(eq(tenant.id, tenantId));
    if (!row) {
      throw new DomainError('TENANT_NOT_FOUND', 'Portal não encontrado.', HttpStatus.NOT_FOUND);
    }
  }
}
