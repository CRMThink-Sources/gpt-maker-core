import { Controller, Get, Param, ParseIntPipe, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  type AdminAgentToolCalls,
  type ChatDialogPage,
  type ChatMessagePage,
  type AdminResponseTraceView,
  type CallPayloadView,
  chatDialogsQuerySchema,
  chatMessagesQuerySchema,
  type AdminAgentUsage,
  type AdminAgentView,
  adminAgentToolCallsQuerySchema,
  adminAgentUsageQuerySchema,
} from '@gptmaker/contracts';
import { createZodDto } from 'nestjs-zod';
import { AdminAuth, CurrentOperator } from './admin-auth.guard';
import { AgentAdminService } from './agent-admin.service';
import type { Operator } from './operator.service';

class UsageQueryDto extends createZodDto(adminAgentUsageQuerySchema) {}
class ChatDialogsQueryDto extends createZodDto(chatDialogsQuerySchema) {}
class ChatMessagesQueryDto extends createZodDto(chatMessagesQuerySchema) {}
class ToolCallsQueryDto extends createZodDto(adminAgentToolCallsQuerySchema) {}

/**
 * Visão do agente de um tenant (spec agent-admin-view): somente leitura, para qualquer operador.
 * A ficha entrega conteúdo do cliente e por isso é auditada (`agent.view`); o uso e as chamadas de
 * ferramenta só trazem metadados e não.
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

  @Get('tool-calls')
  @AdminAuth()
  toolCalls(
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Query() query: ToolCallsQueryDto,
  ): Promise<AdminAgentToolCalls> {
    return this.agents.toolCalls(tenantId, agentId, query);
  }

  /** Conversas e rastro (spec agent-chats): cada leitura é auditada (`agent.chats.view`) antes de responder. */
  @Get('chats')
  @AdminAuth()
  chats(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Query() query: ChatDialogsQueryDto,
  ): Promise<ChatDialogPage> {
    return this.agents.chatDialogs(tenantId, agentId, actor.id, query);
  }

  @Get('chats/:dialogId/messages')
  @AdminAuth()
  chatMessages(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('dialogId') dialogId: string,
    @Query() query: ChatMessagesQueryDto,
  ): Promise<ChatMessagePage> {
    return this.agents.chatMessages(tenantId, agentId, actor.id, dialogId, query);
  }

  @Get('chats/:dialogId/messages/:messageId/trace')
  @AdminAuth()
  chatTrace(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('dialogId') dialogId: string,
    @Param('messageId') messageId: string,
  ): Promise<AdminResponseTraceView> {
    return this.agents.chatTrace(tenantId, agentId, actor.id, dialogId, messageId);
  }

  /** Request e response de uma chamada ao modelo de uma resposta (spec engine-call-payload). */
  @Get('chats/:dialogId/messages/:messageId/calls/:callIndex')
  @AdminAuth()
  chatResponseCall(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('dialogId') dialogId: string,
    @Param('messageId') messageId: string,
    @Param('callIndex', ParseIntPipe) callIndex: number,
  ): Promise<CallPayloadView> {
    return this.agents.chatResponseCall(
      tenantId,
      agentId,
      actor.id,
      dialogId,
      messageId,
      callIndex,
    );
  }

  /** O mesmo para uma falha de resposta. */
  @Get('chats/:dialogId/failures/:failureId/calls/:callIndex')
  @AdminAuth()
  chatFailureCall(
    @CurrentOperator() actor: Operator,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Param('dialogId') dialogId: string,
    @Param('failureId') failureId: string,
    @Param('callIndex', ParseIntPipe) callIndex: number,
  ): Promise<CallPayloadView> {
    return this.agents.chatFailureCall(tenantId, agentId, actor.id, dialogId, failureId, callIndex);
  }
}
