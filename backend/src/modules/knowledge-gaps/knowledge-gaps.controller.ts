import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  type AgentGapListView,
  type AgentGapView,
  gapListQuerySchema,
  resolveGapSchema,
} from '@gptmaker/contracts';
import { createZodDto } from 'nestjs-zod';
import { AppAuth, type AppSession, CurrentSession } from '../tenancy';
import { KnowledgeGapsService } from './knowledge-gaps.service';

/** Id que não é UUID nunca existe: responde 404 como qualquer outro inexistente, não 500 do cast. */
const uuid = () => new ParseUUIDPipe({ errorHttpStatusCode: 404 });

class ListQueryDto extends createZodDto(gapListQuerySchema) {}
class ResolveDto extends createZodDto(resolveGapSchema) {}

/**
 * Lacunas do agente no portal (spec agent-unanswered-questions). Exigem `manage`: trazem texto do
 * cliente final do tenant. Agente de outro tenant, de motor GPTMaker ou lacuna alheia respondem
 * 404 sem dizer qual falhou.
 */
@Controller('app/agents/:agentId/lacunas')
export class KnowledgeGapsController {
  constructor(private readonly gaps: KnowledgeGapsService) {}

  @Get()
  @AppAuth('manage')
  list(
    @CurrentSession() session: AppSession,
    @Param('agentId', uuid()) agentId: string,
    @Query() query: ListQueryDto,
  ): Promise<AgentGapListView> {
    return this.gaps.list(session.tenantId, agentId, query);
  }

  @Post(':id/ignorar')
  @AppAuth('manage')
  ignore(
    @CurrentSession() session: AppSession,
    @Param('agentId', uuid()) agentId: string,
    @Param('id', uuid()) id: string,
  ): Promise<AgentGapView> {
    return this.gaps.ignore(session.tenantId, agentId, id);
  }

  @Post(':id/reabrir')
  @AppAuth('manage')
  reopen(
    @CurrentSession() session: AppSession,
    @Param('agentId', uuid()) agentId: string,
    @Param('id', uuid()) id: string,
  ): Promise<AgentGapView> {
    return this.gaps.reopen(session.tenantId, agentId, id);
  }

  @Post(':id/resolver')
  @AppAuth('manage')
  resolve(
    @CurrentSession() session: AppSession,
    @Param('agentId', uuid()) agentId: string,
    @Param('id', uuid()) id: string,
    @Body() body: ResolveDto,
  ): Promise<AgentGapView> {
    return this.gaps.resolve(session.tenantId, agentId, id, body.trainingId);
  }
}
