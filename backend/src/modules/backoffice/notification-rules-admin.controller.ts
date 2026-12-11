import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  NOTIFICATION_RULE_DAYS_MAX,
  NOTIFICATION_RULE_TYPES,
  type NotificationRulePreview,
  type NotificationRuleView,
  type TenantNotificationRuleView,
  createNotificationRuleSchema,
  setTenantRuleSchema,
  updateNotificationRuleSchema,
} from '@gptmaker/contracts';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AdminAuth, CurrentOperator } from './admin-auth.guard';
import { NotificationRulesAdminService } from './notification-rules-admin.service';
import type { Operator } from './operator.service';

class CreateRuleDto extends createZodDto(createNotificationRuleSchema) {}
class UpdateRuleDto extends createZodDto(updateNotificationRuleSchema) {}
class SetTenantRuleDto extends createZodDto(setTenantRuleSchema) {}
class PreviewQueryDto extends createZodDto(
  z.object({
    type: z.enum(NOTIFICATION_RULE_TYPES),
    days: z.coerce.number().int().min(0).max(NOTIFICATION_RULE_DAYS_MAX),
    ruleId: z.uuid().optional(),
  }),
) {}

/**
 * Regras de aviso automático (spec automatic-notifications): leitura para todos os operadores;
 * criar, editar, excluir e ligar/desligar por portal são só ADMIN e auditados.
 */
@Controller('admin')
export class NotificationRulesAdminController {
  constructor(private readonly rules: NotificationRulesAdminService) {}

  @Get('notification-rules')
  @AdminAuth()
  list(): Promise<NotificationRuleView[]> {
    return this.rules.list();
  }

  @Get('notification-rules/preview')
  @AdminAuth()
  preview(@Query() query: PreviewQueryDto): Promise<NotificationRulePreview> {
    return this.rules.preview(query);
  }

  @Post('notification-rules')
  @AdminAuth('ADMIN')
  create(
    @CurrentOperator() actor: Operator,
    @Body() body: CreateRuleDto,
  ): Promise<NotificationRuleView> {
    return this.rules.create(body, actor.id);
  }

  @Put('notification-rules/:id')
  @AdminAuth('ADMIN')
  update(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateRuleDto,
  ): Promise<NotificationRuleView> {
    return this.rules.update(id, body, actor.id);
  }

  @Delete('notification-rules/:id')
  @AdminAuth('ADMIN')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.rules.remove(id, actor.id);
  }

  @Get('tenants/:id/notification-rules')
  @AdminAuth()
  forTenant(@Param('id', ParseUUIDPipe) id: string): Promise<TenantNotificationRuleView[]> {
    return this.rules.listForTenant(id);
  }

  @Put('tenants/:id/notification-rules/:ruleId')
  @AdminAuth('ADMIN')
  setForTenant(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
    @Body() body: SetTenantRuleDto,
  ): Promise<TenantNotificationRuleView[]> {
    return this.rules.setForTenant(id, ruleId, body.enabled, actor.id);
  }
}
