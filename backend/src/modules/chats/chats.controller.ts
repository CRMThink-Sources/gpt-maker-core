import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  type ChatDialogPage,
  type ChatMessagePage,
  type ResponseTraceView,
  chatDialogsQuerySchema,
  chatMessagesQuerySchema,
} from '@gptmaker/contracts';
import { createZodDto } from 'nestjs-zod';
import { AppAuth, type AppSession, CurrentSession } from '../tenancy';
import { ChatsService } from './chats.service';

class DialogsQueryDto extends createZodDto(chatDialogsQuerySchema) {}
class MessagesQueryDto extends createZodDto(chatMessagesQuerySchema) {}

/**
 * Conversas do agente no portal (spec agent-chats). Exigem `manage`: trazem texto e dados do
 * cliente final do tenant. Somente leitura; agente, diálogo ou mensagem de outro tenant respondem
 * 404 sem dizer qual falhou.
 */
@Controller('app/agents/:agentId/chats')
export class ChatsController {
  constructor(private readonly chats: ChatsService) {}

  @Get()
  @AppAuth('manage')
  list(
    @CurrentSession() session: AppSession,
    @Param('agentId') agentId: string,
    @Query() query: DialogsQueryDto,
  ): Promise<ChatDialogPage> {
    return this.chats.listDialogs(session.tenantId, agentId, query);
  }

  @Get(':dialogId/messages')
  @AppAuth('manage')
  messages(
    @CurrentSession() session: AppSession,
    @Param('agentId') agentId: string,
    @Param('dialogId') dialogId: string,
    @Query() query: MessagesQueryDto,
  ): Promise<ChatMessagePage> {
    return this.chats.messages(session.tenantId, agentId, dialogId, query);
  }

  @Get(':dialogId/messages/:messageId/trace')
  @AppAuth('manage')
  trace(
    @CurrentSession() session: AppSession,
    @Param('agentId') agentId: string,
    @Param('dialogId') dialogId: string,
    @Param('messageId') messageId: string,
  ): Promise<ResponseTraceView> {
    return this.chats.trace(session.tenantId, agentId, dialogId, messageId);
  }
}
