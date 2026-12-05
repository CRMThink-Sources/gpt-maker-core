import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  type AdminAgentUsage,
  type AdminAgentView,
  adminAgentUsageQuerySchema,
} from '@gptmaker/contracts';
import { createZodDto } from 'nestjs-zod';
import { AdminAuth, CurrentOperator } from './admin-auth.guard';
import { AgentAdminService } from './agent-admin.service';
import type { Operator } from './operator.service';

class UsageQueryDto extends createZodDto(adminAgentUsageQuerySchema) {}

/**
 * Visão do agente de um tenant (spec agent-admin-view): somente leitura, para qualquer operador.
 * A ficha entrega conteúdo do cliente e por isso é auditada (`agent.view`); o uso não.
 */
@Controller('admin/tenants/:id/agents/:agentId')
export class AgentAdminController {
  constructor(private readonly agents: AgentAdminService) {}

  @Get()
  @AdminAuth()
  view(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
  ): Promise<AdminAgentView> {
    return this.agents.view(tenantId, agentId, actor.id);
  }

  @Get('usage')
  @AdminAuth()
  usage(
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Query() query: UsageQueryDto,
  ): Promise<AdminAgentUsage> {
    return this.agents.usage(tenantId, agentId, query);
  }
}
