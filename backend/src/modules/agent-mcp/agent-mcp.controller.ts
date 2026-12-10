import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Headers,
} from '@nestjs/common';
import {
  type McpConnectionView,
  type McpToolToggle,
  mcpToolToggleSchema,
  type McpToolView,
} from '@gptmaker/contracts';
import { ZodValidationPipe } from 'nestjs-zod';
import { AppAuth, type AppSession, CurrentSession } from '../tenancy';
import { AgentMcpService } from './agent-mcp.service';

/**
 * Conexões MCP de um agente do tenant da sessão (spec agent-mcp-connections). O corpo de
 * criação/edição é validado no serviço, porque a regra de URL depende do ambiente.
 */
@Controller('app/agents/:agentId/mcp-connections')
export class AgentMcpController {
  constructor(private readonly mcp: AgentMcpService) {}

  @Get()
  @AppAuth()
  list(
    @CurrentSession() session: AppSession,
    @Param('agentId') agentId: string,
  ): Promise<McpConnectionView[]> {
    return this.mcp.list(session.tenantId, agentId);
  }

  @Post()
  @AppAuth('manage')
  create(
    @CurrentSession() session: AppSession,
    @Param('agentId') agentId: string,
    @Body() body: unknown,
    @Headers('origin') origin?: string,
  ): Promise<McpConnectionView> {
    return this.mcp.create(session.tenantId, agentId, body, origin);
  }

  @Put(':id')
  @AppAuth('manage')
  update(
    @CurrentSession() session: AppSession,
    @Param('agentId') agentId: string,
    @Param('id') id: string,
    @Body() body: unknown,
    @Headers('origin') origin?: string,
  ): Promise<McpConnectionView> {
    return this.mcp.update(session.tenantId, agentId, id, body, origin);
  }

  @Delete(':id')
  @AppAuth('manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentSession() session: AppSession,
    @Param('agentId') agentId: string,
    @Param('id') id: string,
  ): Promise<void> {
    return this.mcp.remove(session.tenantId, agentId, id);
  }

  @Post(':id/oauth/authorize')
  @AppAuth('manage')
  @HttpCode(HttpStatus.OK)
  authorize(
    @CurrentSession() session: AppSession,
    @Param('agentId') agentId: string,
    @Param('id') id: string,
    @Headers('origin') origin?: string,
  ): Promise<McpConnectionView> {
    return this.mcp.authorize(session.tenantId, agentId, id, origin);
  }

  @Delete(':id/oauth/authorize')
  @AppAuth('manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  cancelAuthorization(
    @CurrentSession() session: AppSession,
    @Param('agentId') agentId: string,
    @Param('id') id: string,
  ): Promise<void> {
    return this.mcp.cancelAuthorization(session.tenantId, agentId, id);
  }

  @Get(':id/tools')
  @AppAuth()
  tools(
    @CurrentSession() session: AppSession,
    @Param('agentId') agentId: string,
    @Param('id') id: string,
  ): Promise<McpToolView[]> {
    return this.mcp.tools(session.tenantId, agentId, id);
  }

  @Put(':id/tools/:toolId')
  @AppAuth('manage')
  setTool(
    @CurrentSession() session: AppSession,
    @Param('agentId') agentId: string,
    @Param('id') id: string,
    @Param('toolId') toolId: string,
    @Body(new ZodValidationPipe(mcpToolToggleSchema)) body: McpToolToggle,
  ): Promise<McpToolView> {
    return this.mcp.setToolActive(session.tenantId, agentId, id, toolId, body.active);
  }

  @Post(':id/sync')
  @AppAuth('manage')
  @HttpCode(HttpStatus.OK)
  sync(
    @CurrentSession() session: AppSession,
    @Param('agentId') agentId: string,
    @Param('id') id: string,
  ): Promise<McpToolView[]> {
    return this.mcp.sync(session.tenantId, agentId, id);
  }
}
