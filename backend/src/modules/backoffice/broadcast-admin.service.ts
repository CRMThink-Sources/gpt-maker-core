import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type BroadcastAudienceFilter,
  type BroadcastDetail,
  type BroadcastTotals,
  type BroadcastView,
  type CreateBroadcastInput,
} from '@gptmaker/contracts';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { DB, type Database } from '../../shared/database/database.module';
import {
  auditLog,
  backofficeUser,
  broadcast,
  notificationLog,
  tenant,
} from '../../shared/database/schema/index';
import { DomainError } from '../../shared/http/api-exception.filter';
import { NotificationService } from '../notifications';
import { AuditService } from './audit.service';
import { BroadcastAudienceService } from './broadcast-audience.service';

const LIST_LIMIT = 100;

type BroadcastRow = typeof broadcast.$inferSelect;

const notFound = () =>
  new DomainError('BROADCAST_NOT_FOUND', 'Campanha não encontrada.', HttpStatus.NOT_FOUND);

/**
 * Campanhas de notificação do backoffice (spec backoffice-broadcast-notifications): disparo só
 * ADMIN e auditado; lista e detalhe para qualquer operador. A entrega é da fila de avisos; aqui o
 * "enviado, pendente, falha" é lido das linhas de `notification_log` da campanha, que são a lista
 * real de quem recebeu (o operador pode ter ajustado a lista do filtro).
 */
@Injectable()
export class BroadcastAdminService {
  constructor(
    private readonly audience: BroadcastAudienceService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
    @Inject(DB) private readonly db: Database,
  ) {}

  /** Repetir a `idempotencyKey` devolve a campanha já criada, sem enfileirar nem auditar de novo. */
  async create(input: CreateBroadcastInput, actorId: string): Promise<BroadcastView> {
    const [existing] = await this.db
      .select()
      .from(broadcast)
      .where(eq(broadcast.idempotencyKey, input.idempotencyKey));
    if (existing) {
      // A campanha pode ter sido enfileirada e a auditoria ter falhado (500 ao operador): o
      // reenvio com a mesma chave repara o registro, para todo disparo ficar auditado.
      await this.ensureAudited(existing);
      return this.view(existing.id);
    }

    const invalid = await this.audience.invalidIds(input.tenantIds);
    if (invalid.missing.length > 0 || invalid.uninstalled.length > 0) {
      const uninstalled = invalid.uninstalled.map((row) => row.domain);
      throw new DomainError(
        'BROADCAST_INVALID_TENANTS',
        [
          invalid.missing.length > 0
            ? `${invalid.missing.length} portal(is) não encontrado(s)`
            : '',
          uninstalled.length > 0 ? `portal desinstalado: ${uninstalled.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('; ') + '.',
        HttpStatus.UNPROCESSABLE_ENTITY,
        invalid,
      );
    }

    const { broadcast: row, created } = await this.notifications.enqueueBroadcast({
      idempotencyKey: input.idempotencyKey,
      title: input.title,
      messages: input.messages,
      audienceMode: input.audienceMode,
      audienceFilter: input.audienceFilter ?? null,
      tenantIds: input.tenantIds,
      createdBy: actorId,
    });
    // Também quando outra requisição com a mesma chave criou primeiro (`created = false`).
    await this.ensureAudited(row);
    return this.view(row.id);
  }

  /** Grava `broadcast.sent` se a campanha ainda não tem esse registro (o autor é quem a criou). */
  private async ensureAudited(row: BroadcastRow): Promise<void> {
    const [entry] = await this.db
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(and(eq(auditLog.action, 'broadcast.sent'), eq(auditLog.entityId, row.id)))
      .limit(1);
    if (entry) return;
    await this.audit.record({
      actorId: row.createdBy,
      action: 'broadcast.sent',
      entityType: 'broadcast',
      entityId: row.id,
      after: {
        title: row.title,
        messages: row.messages,
        audienceMode: row.audienceMode,
        audienceFilter: row.audienceFilter,
        tenantCount: row.tenantCount,
      },
    });
  }

  async list(): Promise<BroadcastView[]> {
    const rows = await this.db
      .select()
      .from(broadcast)
      .orderBy(desc(broadcast.createdAt))
      .limit(LIST_LIMIT);
    return this.toViews(rows);
  }

  async detail(id: string): Promise<BroadcastDetail> {
    const view = await this.view(id);
    const tenants = await this.db
      .select({
        tenantId: notificationLog.tenantId,
        domain: tenant.domain,
        tenantCode: tenant.tenantCode,
        status: notificationLog.status,
        attempts: notificationLog.attempts,
        lastError: notificationLog.lastError,
        sentAt: notificationLog.sentAt,
      })
      .from(notificationLog)
      .innerJoin(tenant, eq(tenant.id, notificationLog.tenantId))
      .where(eq(notificationLog.broadcastId, id))
      .orderBy(tenant.domain);
    return {
      ...view,
      tenants: tenants.map((row) => ({ ...row, sentAt: row.sentAt?.toISOString() ?? null })),
    };
  }

  private async view(id: string): Promise<BroadcastView> {
    const [row] = await this.db.select().from(broadcast).where(eq(broadcast.id, id));
    if (!row) throw notFound();
    const [view] = await this.toViews([row]);
    return view!;
  }

  private async toViews(rows: BroadcastRow[]): Promise<BroadcastView[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const counts = await this.db
      .select({
        broadcastId: notificationLog.broadcastId,
        status: notificationLog.status,
        total: sql<number>`count(*)::int`,
      })
      .from(notificationLog)
      .where(inArray(notificationLog.broadcastId, ids))
      .groupBy(notificationLog.broadcastId, notificationLog.status);
    const totals = new Map<string, BroadcastTotals>();
    for (const row of counts) {
      const current = totals.get(row.broadcastId!) ?? { sent: 0, pending: 0, failed: 0 };
      if (row.status === 'SENT') current.sent = row.total;
      else if (row.status === 'PENDING') current.pending = row.total;
      else current.failed = row.total;
      totals.set(row.broadcastId!, current);
    }
    const operators = await this.db
      .select({ id: backofficeUser.id, name: backofficeUser.name })
      .from(backofficeUser)
      .where(
        inArray(
          sql`${backofficeUser.id}::text`,
          rows.map((row) => row.createdBy),
        ),
      );
    const names = new Map(operators.map((operator) => [operator.id, operator.name]));
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      messages: row.messages,
      audienceMode: row.audienceMode,
      audienceFilter: (row.audienceFilter as BroadcastAudienceFilter | null) ?? null,
      tenantCount: row.tenantCount,
      createdBy: row.createdBy,
      createdByName: names.get(row.createdBy) ?? null,
      createdAt: row.createdAt.toISOString(),
      totals: totals.get(row.id) ?? { sent: 0, pending: 0, failed: 0 },
    }));
  }
}
