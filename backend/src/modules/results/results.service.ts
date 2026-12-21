import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AgentResultsView,
  DEFAULT_BUSINESS_TIMEZONE,
  isValidTimezone,
  type ResultsPeriod,
} from '@gptmaker/contracts';
import { DomainError } from '../../shared/http/api-exception.filter';
import { type HeatmapCell, ResultsRepository } from './results.repository';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_DAYS = 7;
const HOURS = 24;

const agentNotFound = () =>
  new DomainError('AGENT_NOT_FOUND', 'Agente não encontrado.', HttpStatus.NOT_FOUND);

/** Fuso do horário de atendimento do agente, se válido; senão o padrão (São Paulo). */
export function resultsTimezone(raw: string | null | undefined): string {
  return raw && isValidTimezone(raw) ? raw : DEFAULT_BUSINESS_TIMEZONE;
}

/** Matriz 7 × 24 (0 = domingo, como `extract(dow)` do Postgres) com zeros onde não há dado. */
export function heatmapFrom(cells: HeatmapCell[]): number[][] {
  const matrix = Array.from({ length: WEEK_DAYS }, () => Array.from({ length: HOURS }, () => 0));
  for (const { dow, hour, count } of cells) {
    const row = matrix[dow];
    if (row && hour >= 0 && hour < HOURS) row[hour] = count;
  }
  return matrix;
}

/**
 * Painel de resultados do agente (spec agent-results-panel): só agregados, sem texto de conversa
 * nem dado pessoal. Serve aos dois motores. Agente de outro tenant responde 404.
 */
@Injectable()
export class ResultsService {
  constructor(private readonly repository: ResultsRepository) {}

  async get(
    tenantId: string,
    agentId: string,
    days: ResultsPeriod,
    now: Date = new Date(),
  ): Promise<AgentResultsView> {
    const rawTimezone = await this.repository.agentTimezone(tenantId, agentId);
    if (rawTimezone === undefined) throw agentNotFound();
    const timezone = resultsTimezone(rawTimezone);
    const since = new Date(now.getTime() - days * DAY_MS);

    const [totals, handoffsByReason, cells, trackingSince] = await Promise.all([
      this.repository.totals(tenantId, agentId, since),
      this.repository.handoffsByReason(tenantId, agentId, since),
      this.repository.heatmap(tenantId, agentId, since, timezone),
      this.repository.trackingSince(tenantId, agentId),
    ]);

    return {
      days,
      conversations: totals.conversations,
      handedOff: totals.handedOff,
      withoutHandoff: Math.max(0, totals.conversations - totals.handedOff),
      repliedMessages: totals.repliedMessages,
      // Só defesa: o `group by` nunca devolve contagem zero, mas a spec exige motivos com > 0.
      handoffsByReason: handoffsByReason.filter((entry) => entry.count > 0),
      heatmap: heatmapFrom(cells),
      timezone,
      trackingSince: trackingSince ? trackingSince.toISOString() : null,
    };
  }
}
