import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { type AgentResultsView, resultsQuerySchema } from '@gptmaker/contracts';
import { createZodDto } from 'nestjs-zod';
import { AppAuth, type AppSession, CurrentSession } from '../tenancy';
import { ResultsService } from './results.service';

/** Id que não é UUID nunca existe: responde 404 como qualquer outro inexistente, não 500 do cast. */
const uuid = () => new ParseUUIDPipe({ errorHttpStatusCode: 404 });

class ResultsQueryDto extends createZodDto(resultsQuerySchema) {}

/**
 * Painel de resultados do agente no portal (spec agent-results-panel). Exige `manage`, como as
 * demais telas de gestão do agente. Agente de outro tenant responde 404.
 */
@Controller('app/agents/:agentId/resultados')
export class ResultsController {
  constructor(private readonly results: ResultsService) {}

  @Get()
  @AppAuth('manage')
  get(
    @CurrentSession() session: AppSession,
    @Param('agentId', uuid()) agentId: string,
    @Query() query: ResultsQueryDto,
  ): Promise<AgentResultsView> {
    return this.results.get(session.tenantId, agentId, query.days);
  }
}
