import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  type AdminModelCostChange,
  type AdminModelView,
  createInternalModelSchema,
  createModelSchema,
  modelTenantAccessSchema,
  type ModelTenantAccessView,
  type OpenRouterCatalogView,
  pricingSettingsSchema,
  type PricingSettingsView,
  refreshModelPriceSchema,
  removeModelSchema,
  updateModelSchema,
} from '@gptmaker/contracts';
import { createZodDto } from 'nestjs-zod';
import type { AiModel } from '../models';
import { AdminAuth, CurrentOperator } from './admin-auth.guard';
import { ModelsAdminService } from './models-admin.service';
import type { Operator } from './operator.service';

class CreateModelDto extends createZodDto(createModelSchema) {}
class UpdateModelDto extends createZodDto(updateModelSchema) {}
class RemoveModelDto extends createZodDto(removeModelSchema) {}
class CreateInternalModelDto extends createZodDto(createInternalModelSchema) {}
class RefreshModelPriceDto extends createZodDto(refreshModelPriceSchema) {}
class ModelTenantAccessDto extends createZodDto(modelTenantAccessSchema) {}
class PricingSettingsDto extends createZodDto(pricingSettingsSchema) {}

/** Catálogo de modelos no backoffice: consulta para todos; alterações só ADMIN (auditadas). */
@Controller('admin/models')
export class ModelsAdminController {
  constructor(private readonly models: ModelsAdminService) {}

  @Get()
  @AdminAuth()
  list(): Promise<AdminModelView[]> {
    return this.models.list();
  }

  /** Catálogo do OpenRouter (preço por token, sugestão de créditos). Rota literal antes das `:id`. */
  @Get('openrouter/catalog')
  @AdminAuth()
  openrouterCatalog(): Promise<OpenRouterCatalogView> {
    return this.models.openrouterCatalog();
  }

  @Get('pricing-settings')
  @AdminAuth()
  pricingSettings(): Promise<PricingSettingsView> {
    return this.models.pricingSettings();
  }

  @Put('pricing-settings')
  @AdminAuth('ADMIN')
  updatePricingSettings(
    @CurrentOperator() actor: Operator,
    @Body() body: PricingSettingsDto,
  ): Promise<PricingSettingsView> {
    return this.models.updatePricingSettings(body, actor.id);
  }

  @Post('internal')
  @AdminAuth('ADMIN')
  createInternal(
    @CurrentOperator() actor: Operator,
    @Body() body: CreateInternalModelDto,
  ): Promise<AiModel> {
    return this.models.createInternal(body, actor.id);
  }

  @Post(':id/refresh-price')
  @AdminAuth('ADMIN')
  @HttpCode(HttpStatus.OK)
  refreshPrice(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RefreshModelPriceDto,
  ): Promise<AiModel> {
    return this.models.refreshPrice(id, body, actor.id);
  }

  @Get(':id/tenants')
  @AdminAuth()
  tenantAccess(@Param('id', ParseUUIDPipe) id: string): Promise<ModelTenantAccessView> {
    return this.models.tenantAccess(id);
  }

  @Put(':id/tenants')
  @AdminAuth('ADMIN')
  setTenantAccess(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ModelTenantAccessDto,
  ): Promise<ModelTenantAccessView> {
    return this.models.setTenantAccess(id, body, actor.id);
  }

  @Get(':id/history')
  @AdminAuth()
  history(@Param('id', ParseUUIDPipe) id: string): Promise<AdminModelCostChange[]> {
    return this.models.history(id);
  }

  @Post()
  @AdminAuth('ADMIN')
  create(@CurrentOperator() actor: Operator, @Body() body: CreateModelDto): Promise<AiModel> {
    return this.models.create(body, actor.id);
  }

  @Patch(':id')
  @AdminAuth('ADMIN')
  update(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateModelDto,
  ): Promise<AiModel> {
    return this.models.update(id, body, actor.id);
  }

  @Post(':id/default')
  @AdminAuth('ADMIN')
  @HttpCode(HttpStatus.OK)
  setDefault(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AiModel> {
    return this.models.setDefault(id, actor.id);
  }

  /** Marca o modelo com que agente novo nasce (spec ai-model-catalog); independe do padrão. */
  @Post(':id/initial')
  @AdminAuth('ADMIN')
  @HttpCode(HttpStatus.OK)
  setInitialForNewAgents(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AiModel> {
    return this.models.setInitialForNewAgents(id, actor.id);
  }

  @Delete('initial')
  @AdminAuth('ADMIN')
  @HttpCode(HttpStatus.NO_CONTENT)
  clearInitialForNewAgents(@CurrentOperator() actor: Operator): Promise<void> {
    return this.models.clearInitialForNewAgents(actor.id);
  }

  @Post(':id/activate')
  @AdminAuth('ADMIN')
  @HttpCode(HttpStatus.OK)
  activate(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AiModel> {
    return this.models.setActive(id, true, actor.id);
  }

  @Post(':id/deactivate')
  @AdminAuth('ADMIN')
  @HttpCode(HttpStatus.OK)
  deactivate(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AiModel> {
    return this.models.setActive(id, false, actor.id);
  }

  /** POST (não DELETE): leva corpo com o substituto. */
  @Post(':id/remove')
  @AdminAuth('ADMIN')
  @HttpCode(HttpStatus.OK)
  remove(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RemoveModelDto,
  ): Promise<{ migratedAgents: number }> {
    return this.models.remove(id, body, actor.id);
  }
}
