import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import {
  responseAnalysisRequestSchema,
  type ResponseAnalysisResult,
  type ResponseAnalysisState,
} from '@gptmaker/contracts';
import { createZodDto } from 'nestjs-zod';
import { AppAuth, type AppSession, CurrentSession } from '../tenancy';
import { ResponseAnalysisService } from './response-analysis.service';

class AnalysisRequestDto extends createZodDto(responseAnalysisRequestSchema) {}

/**
 * Análise por IA de uma resposta do agente no portal (spec agent-response-analysis). Exige
 * `manage`: o texto da conversa vai ao provedor de IA. Agente, diálogo ou mensagem de outro tenant
 * respondem 404 como o rastro.
 */
@Controller('app/agents/:agentId/chats/:dialogId/messages/:messageId/analysis')
export class ResponseAnalysisController {
  constructor(private readonly analysis: ResponseAnalysisService) {}

  @Get()
  @AppAuth('manage')
  state(
    @CurrentSession() session: AppSession,
    @Param('agentId') agentId: string,
    @Param('dialogId') dialogId: string,
    @Param('messageId') messageId: string,
  ): Promise<ResponseAnalysisState> {
    return this.analysis.state(session.tenantId, agentId, dialogId, messageId);
  }

  @Post()
  @AppAuth('manage')
  analyze(
    @CurrentSession() session: AppSession,
    @Param('agentId') agentId: string,
    @Param('dialogId') dialogId: string,
    @Param('messageId') messageId: string,
    @Body() body: AnalysisRequestDto,
  ): Promise<ResponseAnalysisResult> {
    return this.analysis.analyze(session.tenantId, agentId, dialogId, messageId, body);
  }
}
