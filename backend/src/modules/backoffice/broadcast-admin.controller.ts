import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  type BroadcastAudiencePreview,
  type BroadcastDetail,
  type BroadcastView,
  createBroadcastSchema,
  previewBroadcastAudienceSchema,
} from '@gptmaker/contracts';
import { createZodDto } from 'nestjs-zod';
import { AdminAuth, CurrentOperator } from './admin-auth.guard';
import { BroadcastAdminService } from './broadcast-admin.service';
import { BroadcastAudienceService } from './broadcast-audience.service';
import type { Operator } from './operator.service';

class PreviewAudienceDto extends createZodDto(previewBroadcastAudienceSchema) {}
class CreateBroadcastDto extends createZodDto(createBroadcastSchema) {}

/**
 * Campanhas de notificação (spec backoffice-broadcast-notifications): pré-visualização e
 * histórico para todos os operadores; o disparo é só ADMIN e auditado.
 */
@Controller('admin/notifications')
export class BroadcastAdminController {
  constructor(
    private readonly audience: BroadcastAudienceService,
    private readonly broadcasts: BroadcastAdminService,
  ) {}

  @Post('audience/preview')
  @AdminAuth()
  @HttpCode(HttpStatus.OK)
  preview(@Body() body: PreviewAudienceDto): Promise<BroadcastAudiencePreview> {
    return this.audience.preview(body.filter);
  }

  @Post('broadcasts')
  @AdminAuth('ADMIN')
  create(
    @CurrentOperator() actor: Operator,
    @Body() body: CreateBroadcastDto,
  ): Promise<BroadcastView> {
    return this.broadcasts.create(body, actor.id);
  }

  @Get('broadcasts')
  @AdminAuth()
  list(): Promise<BroadcastView[]> {
    return this.broadcasts.list();
  }

  @Get('broadcasts/:id')
  @AdminAuth()
  detail(@Param('id', ParseUUIDPipe) id: string): Promise<BroadcastDetail> {
    return this.broadcasts.detail(id);
  }
}
